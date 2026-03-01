---
layout: default
title: Home
---

<section class="hero panel">
  <p class="kicker">Encrypted Transmission</p>
  <h1>The Grid Is Awake</h1>
  <p>
    A live archive from the edge of known space. Every line is a fragment,
    every fragment points to a larger pattern no one has solved yet.
  </p>
  <a class="cta" href="{{ '/blog/' | relative_url }}">Decrypt Mission Logs</a>
</section>

<section class="panel section-head">
  <h2>Recent signals</h2>
  <p>Recovered entries from unknown operators, alien relays, and silent systems.</p>
</section>

<section class="card-grid">
  {% for post in site.posts limit:3 %}
    <article class="panel card">
      <p class="meta">{{ post.date | date: '%b %d, %Y' }}</p>
      <h3><a href="{{ post.url | relative_url }}">{{ post.title }}</a></h3>
      <p>{{ post.excerpt | strip_html | truncate: 120 }}</p>
    </article>
  {% endfor %}
</section>
