---
title: Blog
permalink: /blog/
layout: page
subtitle: Intercepted logs, unresolved puzzles, and clues from the void.
---

{% if site.posts.size > 0 %}
<div class="timeline">
  {% for post in site.posts %}
  <article class="panel timeline-item">
    <p class="meta">{{ post.date | date: '%B %d, %Y' }}</p>
    <h2><a href="{{ post.url | relative_url }}">{{ post.title }}</a></h2>
    <p>{{ post.excerpt | strip_html | truncate: 160 }}</p>
  </article>
  {% endfor %}
</div>
{% else %}
<p>No transmissions recovered yet. Seed a file in <code>_posts/</code> to begin the hunt.</p>
{% endif %}
