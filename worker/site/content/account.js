// Account page markup (behaviour in site/src/account.js).
import { ASSETS } from "../assets.js";

export function accountPage() {
  return `<section class="page-head"><div class="wrap">
<span class="eyebrow"><span class="pill live">Private</span> Runs in your browser</span>
<h1>Your account</h1>
<p class="lead">Your plan, usage and key security in one place. The key stays in this browser tab.</p>
</div></section>
<div class="wrap console account">
<section class="panel" id="a-login">
<form class="f" id="a-login-form" novalidate>
<label><span>API key <small>(<a href="/docs/quickstart">create one</a>)</small></span><input id="a-key" type="password" placeholder="poc_…" autocomplete="off" required></label>
<div class="acts"><button class="btn primary" type="submit">Open account</button></div>
<p class="c-err" id="a-login-err" role="alert"></p>
</form>
</section>
<div id="a-app" hidden>
<div class="c-head"><p class="c-note" id="a-note" role="status" hidden></p><button class="btn sm" type="button" id="a-signout">Sign out</button></div>
<div id="a-body"></div>
</div>
</div>
<script type="module" src="${ASSETS.account}"></script>`;
}
