---
layout: post
title: "Inside the Kubernetes Reconciliation Loop"
subtitle: "A Deep Dive from Reflector to Worker"
date: 2026-03-08
categories: [cs, containerization]
tags: [kubernetes]
excerpt: "# Inside the Kubernetes Reconciliation Loop: A Deep Dive from Reflector to Worker. Most explanations of Kubernetes..."
author: "PPPW"
---

![cover]({{ '/assets/images/posts/2026-03-08/cover.png' | relative_url }})

Most explanations of Kubernetes controllers stop at a single idea:

> Controllers run a **reconciliation loop** that drives the system toward a desired state.

That statement is true, but it hides the real machinery that makes Kubernetes scalable.

Under the hood, a controller is not a simple loop repeatedly polling the API server. Instead, it is a **pipeline of cooperating components** designed to:

1. Efficiently watch API server changes
2. Maintain a local cache of cluster state
3. Schedule reconciliation safely and efficiently

Those components include:

```
Reflector
DeltaFIFO
Shared Informer
Indexer / Store
Lister
Workqueue
Workers
```

Understanding how they interact reveals **why Kubernetes controllers scale to massive clusters while remaining eventually consistent and fault tolerant**.

In this article, we will follow the **full path of an object update**, from the API server all the way to the `reconcile()` function.

---

# The Real Reconciliation Pipeline

When a Kubernetes resource changes, the controller processes it through several stages:

```mermaid
flowchart LR
    A[API Server] --> B[Reflector]
    B --> C[DeltaFIFO]
    C --> D[SharedInformer]
    D --> E[Indexer / Local Cache]
    E --> F[Event Handlers]
    F --> G[Workqueue]
    G --> H[Workers]
    H --> I[Reconcile Function]
```

This pipeline solves three distinct problems:

| Problem                   | Component          |
| ------------------------- | ------------------ |
| Watching cluster changes  | Reflector          |
| Maintaining local cache   | Informer + Indexer |
| Scheduling reconciliation | Workqueue          |

Each piece exists for a reason.

Let's walk through them one by one.

---

# Reflector: Watching the API Server

The **Reflector** is the component that communicates with the Kubernetes API server.

Its job is simple:

> Keep a local view of cluster state synchronized with the API server.

The core method is:

```go
func (r *Reflector) ListAndWatch(stopCh <-chan struct{}) error
```

The algorithm follows this sequence:

1. Perform a **LIST** request to get all existing objects.
2. Record the returned **resourceVersion**.
3. Start a **WATCH** stream from that version.
4. Stream future updates.

Conceptually:

```mermaid
sequenceDiagram
    participant Controller
    participant API

    Controller->>API: LIST /pods
    API-->>Controller: objects + resourceVersion
    Controller->>API: WATCH from resourceVersion
    API-->>Controller: ADDED / MODIFIED / DELETED events
```

If the watch stream breaks (network issues, timeouts, etc.), the reflector restarts the process.

The Reflector does **not** directly call controller logic.
Instead, it pushes updates into an intermediate queue called **DeltaFIFO**.

---

# DeltaFIFO: Accumulating Object Changes

DeltaFIFO is often confused with the controller's workqueue, but they serve very different roles.

**DeltaFIFO sits between the Reflector and the local cache.**

Its purpose is to **accumulate object deltas**.

Internally it maintains:

```go
items map[string]Deltas
```

Where:

```
key → [Added, Updated, Updated, Deleted, Sync]
```

Example timeline:

```mermaid
graph LR
    A[Pod Created] --> B[Pod Updated]
    B --> C[Pod Updated]
    C --> D[Pod Deleted]
```

DeltaFIFO stores this history as:

```
podA → [Added, Updated, Updated, Deleted]
```

Why keep the deltas?

Because the consumer (the informer) needs to apply **all relevant changes** when updating the cache.

Another key property:

> DeltaFIFO deduplicates queue entries by key.

Even if multiple updates happen quickly, the key appears **once** in the queue, but its delta list records everything.

---

# SharedInformer: Maintaining the Local Cache

The **SharedInformer** consumes DeltaFIFO entries.

For each batch of deltas, it executes:

```go
handleDeltas(...)
```

This function performs two operations:

1. **Update the local cache**
2. **Notify event handlers**

Conceptually:

```mermaid
flowchart TD
    A[DeltaFIFO Pop]
    A --> B[Update Indexer Cache]
    A --> C[Notify Event Handlers]
```

This separation is important.

The informer ensures that **the cache is already updated before any controller logic runs**.

This means reconciliation logic can read **current cluster state** directly from the cache.

---

# Store and Indexer: The Controller’s Local Database

The local cache used by informers is implemented using several layers.

```
ThreadSafeStore
      ↓
Store
      ↓
Indexer
```

### ThreadSafeStore

A thread-safe key-value map storing objects.

Core operations:

```go
Add(obj)
Update(obj)
Delete(obj)
Get(key)
List()
```

### Indexer

Adds **secondary indices**.

Example:

```
namespace → list of objects
nodeName → list of pods
```

This allows efficient lookups without hitting the API server.

Why this matters:

Controllers may perform **thousands of reads per second**.
Doing that against the API server would overload the control plane.

Instead, controllers read from their **local indexed cache**.

---

# Listers: Typed Access to the Cache

Controllers rarely interact with the indexer directly.

Instead they use **listers**, which are typed wrappers generated by Kubernetes tooling.

Example:

```go
pod, err := podLister.Pods(namespace).Get(name)
```

Listers provide:

* Typed access
* Namespace scoping
* Efficient lookups

Most reconciliation reads are served entirely from this cache.

---

# Event Handlers: Where Controllers Hook In

Once the informer updates the cache, it notifies registered event handlers.

Handlers implement:

```go
OnAdd(obj)
OnUpdate(oldObj, newObj)
OnDelete(obj)
```

Typical controller code looks like:

```go
informer.AddEventHandler(cache.ResourceEventHandlerFuncs{
    AddFunc: enqueue,
    UpdateFunc: func(oldObj, newObj interface{}) {
        enqueue(newObj)
    },
    DeleteFunc: enqueue,
})
```

The handler performs minimal work.

Its job is simply:

```
object → key → enqueue
```

Actual reconciliation happens later.

---

# Workqueue: Scheduling Reconciliation

The controller's **workqueue** schedules reconciliation work.

Unlike DeltaFIFO, the workqueue contains **keys**, not object data.

Example key:

```
default/nginx-pod
```

Internally the queue maintains three structures:

```
dirty set
processing set
FIFO queue
```

Conceptually:

```mermaid
flowchart TD
    A[Add key] --> B[dirty set]
    B --> C[FIFO queue]
    C --> D[Worker Get]
    D --> E[processing set]
```

Guarantees:

1. **No duplicate keys**
2. **No concurrent processing of the same key**
3. **Automatic retry with backoff**

This design allows many workers to run concurrently without race conditions.

---

# Workers: Executing the Reconciliation Loop

Workers pull keys from the queue and execute the reconcile logic.

Typical pattern:

```go
for {
    key, shutdown := queue.Get()
    if shutdown {
        return
    }

    err := reconcile(key)

    if err != nil {
        queue.AddRateLimited(key)
    } else {
        queue.Forget(key)
    }

    queue.Done(key)
}
```

The reconcile function typically performs:

1. Retrieve the object from the lister
2. Inspect cluster state
3. Compute the difference
4. Perform required actions

Example flow:

```mermaid
flowchart TD
    A[Worker Get Key]
    A --> B[Lister Get Object]
    B --> C[Observe Current State]
    C --> D[Compute Diff]
    D --> E[Apply Changes]
```

Workers may run in parallel, but **each key is processed by only one worker at a time**.

---

# Putting Everything Together

The complete controller architecture looks like this:

```mermaid
flowchart LR
    A[API Server] --> B[Reflector]
    B --> C[DeltaFIFO]
    C --> D[SharedInformer]
    D --> E[Indexer Cache]
    E --> F[Event Handler]
    F --> G[Workqueue]
    G --> H[Workers]
    H --> I[Reconcile]
```

Each stage serves a specific purpose:

| Stage          | Responsibility            |
| -------------- | ------------------------- |
| Reflector      | Watch API server changes  |
| DeltaFIFO      | Accumulate change history |
| Informer       | Maintain local cache      |
| Indexer/Lister | Provide fast reads        |
| Workqueue      | Schedule reconciliation   |
| Workers        | Execute control logic     |

---

# Why This Architecture Works

This design enables Kubernetes controllers to scale and remain resilient.

### Minimal API server load

Most reads happen from the **local informer cache**, not the API server.

---

### Event deduplication

Rapid update bursts collapse into a single reconciliation.

---

### Safe concurrency

Workqueue ensures:

```
same key → single worker
```

---

### Crash recovery

If a controller crashes:

1. The queue is rebuilt from informer events
2. Reconciliation recomputes state

No workflow state is lost.

---

# Final Thoughts

The Kubernetes reconciliation loop is often described as a simple concept:

> repeatedly compare desired state with observed state.

But the real system is far more sophisticated.

Behind every controller lies a carefully designed pipeline:

```
Reflector → DeltaFIFO → Informer → Cache → Workqueue → Workers
```

This architecture separates three concerns:

* **Observing cluster state**
* **Maintaining a consistent cache**
* **Scheduling reconciliation safely**

That separation is what allows Kubernetes to run **thousands of controllers across massive clusters** while maintaining eventual consistency.

Once the pipeline is understood, the behavior of controllers becomes much easier to reason about.

Hope this helps.

# Reference:
- [Kubernetes Documentation/Controllers](https://kubernetes.io/docs/concepts/architecture/controller/)
- [kubernetes/client-go](https://github.com/kubernetes/client-go/tree/master)
- [Understanding and Implementing the Reconciliation Loop Pattern](https://oneuptime.com/blog/post/2026-02-09-operator-reconciliation-loop/view)
- [Hands-on Kubernetes Operator Development: Reconcile loop](https://www.codereliant.io/p/hands-on-kubernetes-operator-development-part-2)
