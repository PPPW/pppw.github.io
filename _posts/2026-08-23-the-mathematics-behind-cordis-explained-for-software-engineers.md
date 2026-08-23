---
layout: post
title: "The Mathematics Behind Cordis, Explained for Software Engineers"
date: 2026-08-23
categories: [ai, agent]
tags: [cordis, deepseek, harness]
excerpt: "[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) is an open-source agent harness developed by DeepSeek AI. Its architecture takes the..."
author: "PPPW"
math: true
---

![cover]({{ '/assets/images/posts/2026-08-23/cover.png' | relative_url }})

[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) is an open-source agent harness developed by DeepSeek AI. Its architecture takes the idea that "everything is a plugin" quite literally: tools, execution environments, memory, permissions, interfaces, and other agent capabilities can all be supplied as replaceable components.

Cordis is the framework underneath that plugin system. It is not an agent framework itself, nor is it tied to a particular application domain. The paper calls it a *meta-framework*: it provides the rules for loading, unloading, and reconnecting components while the host process keeps running. DeepSeek Harness supplies the agent-specific components; Cordis manages how those components affect and depend on the rest of the system.

The design is described in the paper [A Programming Paradigm for Spatiotemporal Composability](https://github.com/cordiverse/paper).

I enjoy the mathematical side of papers like this, but here the complex notation actually describes familiar software engineering ideas, so I want to unpack it in those terms.

Most familiar forms of software composition are static. Function calls, imports, and class hierarchies are largely fixed before a program starts. A plugin system or a self-evolving agent harness has a harder problem: components may arrive, leave, or be replaced while the program is still serving requests and holding live state.

The paper splits this problem into two dimensions:

- **Temporal composability:** when a component is removed, the system must undo everything that component changed without disturbing unrelated components: allocated resources, registered event handlers, state mutations, and so on.
- **Spatial composability:** a component must be able to declare what it needs from other components, and the runtime must update those connections when providers appear, disappear, or are replaced.

Processes and containers provide a coarse version of these guarantees. Killing a process cleans up its resources, and an orchestrator can manage dependencies between services. But restarting a whole process to remove one plugin also throws away caches, connections, and work in progress. Moving every component behind a service boundary avoids some lifecycle problems, but replaces local calls with network communication and still does not describe dependencies between components in the same process.

Cordis works at component granularity. It turns effects and coeffects, which are normally used as compile-time concepts, into things the runtime can operate on. Effects describe how a component changes its environment; Cordis requires those changes to carry inverses so they can be undone. Coeffects describe what a component requires from its environment; Cordis tracks those requirements and reacts when their availability changes. The paper then combines both sides into a component lifecycle and shows how the local guarantees extend to a system whose components are interleaved.

The paper uses category-theoretic language to give dynamic composition a mathematical foundation. The notation is dense, but the path through it is fairly direct: track changes, track dependencies, combine the two, and then attach the result to a runtime component.

### Effects and temporal composability

Start with a context type, written as $$\Gamma$$. A side effect is treated as a transformation $$f : \Gamma \to \Gamma$$. These transformations form a monoid under composition: two transformations can be composed, grouping does not change the result, and the identity function leaves the context alone.

To make an effect revertible, pair the forward transformation $$f$$ with an inverse $$g$$. The inverse is one-sided: for the state where the effect was applied, $$g(f(\gamma)) = \gamma$$. If two effects run in sequence, their inverses must accumulate in the opposite order. The second effect is undone first, followed by the first effect. The paper calls this reversal of order *twisted composition*.

The effect context is a pair:

$$
\partial\Gamma = \Gamma \times (\Gamma \to \Gamma)
$$

Or $$(\gamma, \varphi)$$, where:

- $$\gamma$$, the current context state;
- $$\varphi$$, the accumulator containing the inverses of the effects performed so far.

Initially, it's $$(\gamma_0, \mathrm{id}_\Gamma)$$, where $$\gamma_0$$ is the initial effect context, $$\mathrm{id}_\Gamma$$ is the identity function (basically nothing to be reservsed). When an effect $$f$$ runs and supplies an inverse $$g$$, tracking it changes the pair like this:

$$
(\gamma, \varphi) \mapsto (f(\gamma), \varphi \circ g)
$$

Because function composition is read from right to left, the newest inverse runs first. After several effects, applying $$\varphi$$ to the current state walks those effects backward and returns to the initial state. Recovery then resets the accumulator to the identity function:

$$
(\gamma, \varphi) \mapsto (\varphi(\gamma), \mathrm{id}_\Gamma)
$$

In real programs, an inverse often cannot be chosen before the effect sees the current state. Removing an item from a map, for example, may need to remember the old value. The paper therefore defines an effect function as one that returns both the new context and an inverse chosen at the moment of application:

$$
e : \Gamma \to \Gamma \times (\Gamma \to \Gamma)
$$

That gives Cordis its temporal guarantee. Loading a component runs its effects and accumulates their inverses. Unloading it runs the accumulated inverse.

There is one complication when several components modify the same context. Reverting in strict last-in, first-out order works without any extra assumption. Reverting one component while later, unrelated effects remain in place requires those effects to be independent: their forward and inverse transformations must commute, and one effect must not change which inverse the other produces. Where that independence does not hold, order has to come from somewhere else: either the component’s own LIFO accumulator or an explicit dependency between components.

### Coeffects and spatial composability

An effect describes what a component does to its environment. A coeffect describes what the component needs from that environment. In Cordis, the coeffect context formalizes an inversion-of-control container as a typed, partial mapping from dependency keys to values:

$$
\Sigma = (k : K) \rightharpoonup V_k
$$

A component declares a set of required keys, called its coeffect specification. The specification is satisfied only when every declared key is present in the context. This turns a dependency graph into a condition the runtime can check instead of a convention each component has to implement for itself.

The `set` operation is also a revertible effect. Registering a value under a key returns an inverse that removes the same binding. Dependency registration and effect recovery are therefore not separate mechanisms: providing a dependency is an effect, and withdrawing the component recovers that effect.

Whenever the coeffect context changes, Cordis compares the specification before and after the change. The paper classifies the result in three ways:

- **Activating:** the specification was unsatisfied and is now satisfied;
- **Deactivating:** it was satisfied and is now unsatisfied;
- **Neutral:** its satisfaction did not change.

An activating transition can start the component’s effects. A deactivating transition recovers them. This is what makes the dependency system reactive: a consumer does not need to poll for its dependencies or write ad hoc code for provider replacement.

The paper also extends this model with isolation and interception. Isolation lets the same logical key resolve to different values in different contexts. Interception attaches context-specific metadata or behavior to a dependency access. Both derive child contexts rather than mutating the shared table, so discarding the child context is enough to discard the adjustment.

### The unified context

The paper then combines the effect state, its accumulator, and the coeffect table into one recursive context type:

$$
\Gamma_\infty = \mu\Gamma.\; \Gamma \times (\Gamma \to \Gamma) \times \Sigma
$$

The three parts are the current context state, the recovery accumulator, and the dependency context. The recursive shape allows contexts to contain child contexts. A parent can accumulate the effects of its children, so loading and unloading can work at any level of the component tree.

"Recovery" here does not mean reconstructing the exact same physical state bit for bit. Freeing a block of memory does not restore the heap layout that existed before allocation. The paper instead uses observational equivalence: two recovered states count as equivalent when the operations exposed through their coeffects cannot tell them apart. That is the recovery a real runtime can promise.

### Components and Fibers

With the unified context in place, the paper defines a component as a triple:

$$
(\text{coeffect specification},\; \text{provision},\; \text{effect})
$$

The coeffect specification says which keys the component reads. The provision says which keys it may add to the environment. The effect describes what happens while the component is active and supplies the inverse used to withdraw its contribution.

A runtime instantiation of a component is called a **Fiber**. Each Fiber has its own lifecycle state, parent, dependency table, recovery accumulator, and committed view of the providers it activated against. When all required dependencies are available, the Fiber can activate and run its effects. When a provider disappears or is replaced, the committed view no longer matches the target view, so the Fiber deactivates, recovers its effects, and may activate again against the new providers.

This lifecycle ordering matters during teardown. A provider first stops advertising itself as available, which tells its dependents to deactivate. It waits for those dependents to finish their own cleanup before removing the values they may still need during that cleanup. The calculus in Section 4 spells out this behavior for insertion, retirement, activation, deactivation, asynchronous work, interruption, and failure, then proves the corresponding system-wide composability properties.

Section 5 maps the formal model onto a practical API. `ctx.effect(callback)` runs an effect and collects the inverse functions it returns. `ctx.set(key, value)` provides a coeffect through that same effect mechanism, while `ctx.get(key)` resolves one. `ctx.use(component, config)` creates a Fiber and attaches its lifecycle to the parent context.

The runtime folds inverses in LIFO order and makes disposal idempotent. It also notifies affected Fibers whenever a provided key changes, recomputes their target dependencies, and coordinates asynchronous loading and unloading. Cordis can track and run the inverse supplied by an effect, but it cannot prove that the inverse is correct; writing an inverse that actually undoes its effect remains the component author’s responsibility.

Above the core library, the component loader reconciles a declarative configuration with the live Fiber tree. It can update only the entries whose configuration changed, and its hot-module replacement layer can withdraw an old component and instantiate the replacement without restarting the process. If a module reload fails, the loader restores the previous modules and Fibers rather than leaving the system half-reloaded.

In short, Cordis treats unloading as recovery and dependency management as a reactive process. Revertible effects handle the first; coeffects and the Fiber lifecycle handle the second. I hope translating the paper into these software-engineering terms makes its formal sections easier to read.
