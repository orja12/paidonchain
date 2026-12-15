// Merchant console markup (behaviour in site/src/console.js).
import { ASSETS } from "../assets.js";

export function consolePage() {
  return `<section class="page-head"><div class="wrap">
<span class="eyebrow"><span class="pill live">Beta</span> Runs in your browser</span>
<h1>Console</h1>
<p class="lead">Usage, keys, checkouts, claims, webhooks, events and watches for your API key. The key stays in this browser tab; the console only calls the public API.</p>
</div></section>
<div class="wrap console">
<section class="panel" id="c-login">
<form class="f" id="c-login-form" novalidate>
<label><span>API key <small>(<a href="/docs/quickstart">create one</a>)</small></span><input id="c-key" type="password" placeholder="poc_…" autocomplete="off" required></label>
<div class="acts"><button class="btn primary" type="submit">Open console</button></div>
<p class="c-err" id="c-login-err" role="alert"></p>
</form>
</section>
<section id="c-app" hidden>
<div class="c-head"><div class="seg" id="c-tabs" role="tablist" aria-label="Console sections">
<button type="button" role="tab" id="overview" data-s="overview">Overview</button><button type="button" role="tab" id="billing" data-s="billing">Billing</button><button type="button" role="tab" id="checkouts" data-s="checkouts">Checkouts</button><button type="button" role="tab" id="claims" data-s="claims">Claims</button><button type="button" role="tab" id="webhooks" data-s="webhooks">Webhooks</button><button type="button" role="tab" id="events" data-s="events">Events</button><button type="button" role="tab" id="watches" data-s="watches">Watches</button><button type="button" role="tab" id="keys" data-s="keys">Key</button>
</div><button class="btn sm" type="button" id="c-signout">Sign out</button></div>
<p class="c-note" id="c-note" role="status" hidden></p>
<div class="panel c-panel" id="c-panel" role="tabpanel" aria-live="polite"></div>
</section>
</div>
<script type="module" src="${ASSETS.console}"></script>`;
}
