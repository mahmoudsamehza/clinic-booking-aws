import { createHash } from 'node:crypto';

// Clinic theme layered on top of Bootstrap. Served from /static/app.css with the
// Atkinson Hyperlegible font embedded (no external requests, CSP stays 'self').

export const THEME_CSS = String.raw`
:root{
  --paper:#F3F6F5; --surface:#FFFFFF; --ink:#11292D; --ink-soft:#4A6064; --line:#D9E2E0;
  --teal:#0E6B63; --teal-dark:#0A524C; --teal-wash:#E3F0EE;
  --marigold:#E3A73A; --marigold-wash:#FBF0DA; --brick:#B0432F; --brick-wash:#F6E4E0;
  --bs-body-font-family:"Atkinson Hyperlegible",system-ui,sans-serif;
  --bs-body-color:var(--ink); --bs-body-bg:var(--paper);
  --bs-primary:#0E6B63; --bs-primary-rgb:14,107,99; --bs-link-color:#0E6B63; --bs-link-hover-color:#0A524C;
  --bs-border-color:var(--line); --bs-border-radius:.6rem;
}
body{font-size:1.0625rem;line-height:1.55;background:var(--paper);min-height:100vh;display:flex;flex-direction:column}
main{flex:1}
h1,h2,h3,.h1,.h2,.h3,.h4,.h5,.h6{font-weight:700;letter-spacing:-.01em;color:var(--ink)}
.h3,h1.h3{font-size:1.75rem}
a{color:var(--teal);text-underline-offset:.18em}
a:hover{color:var(--teal-dark)}
:focus-visible{outline:3px solid var(--marigold);outline-offset:2px}

/* header */
.site-header{background:var(--ink);color:#fff}
.site-header .brand{display:flex;align-items:center;gap:.6rem;color:#fff;text-decoration:none;font-weight:700;font-size:1.2rem}
.brand-mark{width:2rem;height:2rem;border-radius:.5rem;background:var(--teal);display:grid;place-items:center}
.site-nav{display:flex;flex-wrap:wrap;gap:.25rem}
.site-nav a{color:#C9D8D6;text-decoration:none;padding:.4rem .8rem;border-radius:999px;font-size:.98rem}
.site-nav a:hover{color:#fff;background:rgba(255,255,255,.08)}
.site-nav a[aria-current=page]{color:var(--ink);background:#fff}
.who{color:#C9D8D6;font-size:.95rem}
.who b{color:#fff;font-weight:700}
.btn-ghost{color:#fff;border:1px solid rgba(255,255,255,.35);background:transparent}
.btn-ghost:hover{background:#fff;color:var(--ink)}
.count{display:inline-block;min-width:1.35rem;padding:0 .35rem;margin-left:.3rem;border-radius:999px;background:var(--marigold);color:var(--ink);font-size:.8rem;font-weight:700;text-align:center}
.demo-strip{background:var(--marigold-wash);color:#6B4E12;font-size:.85rem;text-align:center;padding:.3rem 1rem}

/* page header */
.page-head{display:flex;flex-wrap:wrap;align-items:end;justify-content:space-between;gap:1rem;margin:2rem 0 1.5rem}
.page-head p{color:var(--ink-soft);margin:0}
.page-head h1{margin:0 0 .25rem}

/* surfaces */
.panel{background:var(--surface);border:1px solid var(--line);border-radius:.9rem;padding:1.25rem 1.5rem}
.panel + .panel{margin-top:1rem}
.panel h2{font-size:1.15rem;margin-bottom:.9rem}
.card{border-color:var(--line);border-radius:.9rem}
.muted{color:var(--ink-soft)}
.empty{color:var(--ink-soft);padding:1.25rem;border:1px dashed var(--line);border-radius:.9rem;background:rgba(255,255,255,.5)}

/* buttons + forms */
.btn{font-weight:700;border-radius:.6rem;padding:.5rem 1rem}
.btn-sm{padding:.3rem .7rem;font-size:.9rem}
.btn-primary{--bs-btn-bg:var(--teal);--bs-btn-border-color:var(--teal);--bs-btn-hover-bg:var(--teal-dark);--bs-btn-hover-border-color:var(--teal-dark);--bs-btn-active-bg:var(--teal-dark)}
.btn-outline-primary{--bs-btn-color:var(--teal);--bs-btn-border-color:var(--teal);--bs-btn-hover-bg:var(--teal);--bs-btn-hover-border-color:var(--teal)}
.btn-danger{--bs-btn-bg:var(--brick);--bs-btn-border-color:var(--brick);--bs-btn-hover-bg:#8E3424;--bs-btn-hover-border-color:#8E3424}
.btn-outline-danger{--bs-btn-color:var(--brick);--bs-btn-border-color:#E2B7AE;--bs-btn-hover-bg:var(--brick);--bs-btn-hover-border-color:var(--brick)}
.form-control,.form-select{border-radius:.6rem;padding:.6rem .8rem;border-color:#C5D1CF}
.form-control:focus,.form-select:focus{border-color:var(--teal);box-shadow:0 0 0 .2rem rgba(14,107,99,.18)}
.form-label{font-weight:700;font-size:.95rem}
.form-check-input:checked{background-color:var(--teal);border-color:var(--teal)}
.alert{border-radius:.7rem;border:0}
.alert-success{background:var(--teal-wash);color:var(--teal-dark)}
.alert-danger{background:var(--brick-wash);color:#7A2C1E}
.alert-warning{background:var(--marigold-wash);color:#6B4E12}
.alert-info{background:#E6EEF6;color:#2B4A66}

/* status */
.status{display:inline-flex;align-items:center;gap:.35rem;font-size:.85rem;font-weight:700;padding:.15rem .6rem;border-radius:999px}
.status::before{content:"";width:.5rem;height:.5rem;border-radius:50%;background:currentColor}
.status-pending{background:var(--marigold-wash);color:#8A5F10}
.status-confirmed{background:var(--teal-wash);color:var(--teal-dark)}
.status-completed{background:#E6EEF6;color:#2B4A66}
.status-cancelled{background:#ECEFEF;color:#6B7678}

/* the appointment ticket: the one bold element */
.ticket{display:grid;grid-template-columns:6.5rem 1fr auto;align-items:stretch;background:var(--surface);border:1px solid var(--line);border-radius:1rem;overflow:hidden}
.ticket + .ticket{margin-top:.75rem}
.ticket-date{background:var(--teal);color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:.9rem .5rem;position:relative}
.ticket-date::after{content:"";position:absolute;right:-1px;top:.6rem;bottom:.6rem;border-right:2px dashed var(--paper)}
.ticket-day{font-size:2.6rem;font-weight:700;line-height:1}
.ticket-month{font-size:.95rem;opacity:.9}
.ticket-body{padding:1rem 1.25rem}
.ticket-time{font-size:1.25rem;font-weight:700}
.ticket-who{color:var(--ink-soft)}
.ticket-actions{display:flex;align-items:center;gap:.5rem;padding:1rem 1.25rem}
.ticket.is-pending .ticket-date{background:#B88420}
.ticket.is-past .ticket-date{background:#8A9A9C}
@media (max-width:576px){.ticket{grid-template-columns:5rem 1fr}.ticket-date{grid-row:1/3}.ticket-actions{grid-column:2;padding-top:0}}

/* history list */
.rows{list-style:none;margin:0;padding:0}
.rows li{display:flex;flex-wrap:wrap;gap:.5rem 1rem;align-items:center;justify-content:space-between;padding:.75rem 0;border-bottom:1px solid var(--line)}
.rows li:last-child{border-bottom:0}

/* booking */
.doctor-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(15rem,1fr));gap:.75rem}
.doctor{display:flex;gap:.8rem;align-items:center;padding:.9rem 1rem;background:var(--surface);border:1px solid var(--line);border-radius:.9rem;color:var(--ink);text-decoration:none}
.doctor:hover{border-color:var(--teal)}
.doctor[aria-current=true]{border:2px solid var(--teal);background:var(--teal-wash)}
.avatar{flex:none;width:2.6rem;height:2.6rem;border-radius:50%;display:grid;place-items:center;background:var(--ink);color:#fff;font-weight:700}
.doctor small{display:block;color:var(--ink-soft)}
.days{display:flex;gap:.5rem;overflow-x:auto;padding-bottom:.25rem}
.day{flex:none;text-align:center;min-width:4.2rem;padding:.5rem .4rem;border:1px solid var(--line);border-radius:.8rem;background:var(--surface);color:var(--ink);text-decoration:none;line-height:1.15}
.day b{display:block;font-size:1.35rem}
.day small{color:var(--ink-soft)}
.day:hover{border-color:var(--teal)}
.day[aria-current=true]{background:var(--ink);border-color:var(--ink);color:#fff}
.day[aria-current=true] small{color:#C9D8D6}
.day.is-off{opacity:.45}
.slot-group h3{font-size:1rem;color:var(--ink-soft);margin:1rem 0 .5rem}
.slots{display:flex;flex-wrap:wrap;gap:.5rem}
.slots .btn-check + label{min-width:5.2rem;border:1px solid #C5D1CF;background:var(--surface);color:var(--ink);font-weight:700}
.slots .btn-check:checked + label{background:var(--teal);border-color:var(--teal);color:#fff}
.slots .btn-check:disabled + label{text-decoration:line-through;opacity:.4}

/* stats */
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(9.5rem,1fr));gap:.75rem;margin-bottom:1.5rem}
.stat{background:var(--surface);border:1px solid var(--line);border-radius:.9rem;padding:1rem 1.1rem}
.stat b{display:block;font-size:2rem;line-height:1.1}
.stat span{color:var(--ink-soft);font-size:.95rem}
.text-decoration-reset{text-decoration:none;color:inherit}
.stat.is-alert{border-color:var(--marigold);background:var(--marigold-wash)}

/* auth pages */
.auth{display:grid;grid-template-columns:1fr 1fr;min-height:calc(100vh - 8rem);gap:0;margin:2rem 0;border-radius:1.2rem;overflow:hidden;border:1px solid var(--line);background:var(--surface)}
.auth-side{background:var(--ink);color:#fff;padding:3rem;display:flex;flex-direction:column;justify-content:space-between}
.auth-side h1{color:#fff;font-size:2.4rem;line-height:1.1;max-width:14ch}
.auth-side p{color:#C9D8D6;max-width:36ch}
.auth-side ul{list-style:none;padding:0;margin:0;color:#C9D8D6}
.auth-side li{padding:.35rem 0;border-top:1px solid rgba(255,255,255,.12)}
.auth-form{padding:3rem;max-width:30rem;width:100%;align-self:center;justify-self:center}
@media (max-width:860px){.auth{grid-template-columns:1fr}.auth-side{padding:2rem}.auth-side ul{display:none}.auth-form{padding:2rem}}

/* tables (admin) */
.table{--bs-table-bg:transparent;margin:0}
.table > :not(caption) > * > *{padding:.7rem .6rem;border-color:var(--line)}
.table thead th{font-size:.9rem;color:var(--ink-soft);font-weight:700}
.trunc{max-width:10rem}
.narrow{max-width:48rem}
footer.site-foot{color:var(--ink-soft);font-size:.9rem;padding-top:2rem;padding-bottom:2rem}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}
`;

// Changes whenever the theme changes, so browsers never reuse an old cached stylesheet.
export const CSS_VERSION = createHash('sha256').update(THEME_CSS).digest('hex').slice(0, 10);
