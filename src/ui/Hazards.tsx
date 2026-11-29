import type { JSX } from 'preact';
import { DEPARTMENTS } from '../sim/economy/departments';
import { HAZARD_NAMES, type HazardKind } from '../sim/hazards/hazards';
import { actions, ui } from './store';
import './hazards.css';

const usd = (n: number): string => `${n < 0 ? '-' : ''}$${Math.abs(Math.round(n)).toLocaleString('en-US')}`;

/** A small glyph for each kind of hazard. */
function HazardIcon(props: { kind: HazardKind; size?: number }): JSX.Element {
  const s = props.size ?? 22;
  const common = { width: s, height: s, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round' as const, 'stroke-linejoin': 'round' as const, 'aria-hidden': true };
  switch (props.kind) {
    case 'earthquake':
      return (
        <svg {...common}>
          <path d="M2 12h4l2-6 3 12 3-9 2 5 2-2h4" />
        </svg>
      );
    case 'flood':
      return (
        <svg {...common}>
          <path d="M3 15c2 0 2-1.5 4.5-1.5S10 15 12 15s2-1.5 4.5-1.5S19 15 21 15" />
          <path d="M3 19.5c2 0 2-1.5 4.5-1.5S10 19.5 12 19.5s2-1.5 4.5-1.5 2.5 1.5 4.5 1.5" />
          <path d="M12 3c2.5 3.2 3.6 5.2 3.6 6.6a3.6 3.6 0 0 1-7.2 0C8.4 8.2 9.5 6.2 12 3z" />
        </svg>
      );
    case 'fire':
      return (
        <svg {...common}>
          <path d="M12 3c1 3.5 5 5.4 5 10a5 5 0 0 1-10 0c0-2.4 1.2-3.8 2.4-5 .2 1.8 1 2.8 2 3.2C11 9 11.2 6 12 3z" />
        </svg>
      );
    case 'cyclone':
      return (
        <svg {...common}>
          <path d="M20 7c-2.5-2.5-8-3-11.5-.5C5 9 5.5 14 9 15.5c3 1.3 6-1 5-3.5-.8-2-3.6-1.8-4 0" />
          <path d="M4 17c2.5 2.5 8 3 11.5.5" />
        </svg>
      );
    case 'raid':
      return (
        <svg {...common}>
          <path d="M12 4v4M12 16v4M4 12h4M16 12h4" />
          <circle cx="12" cy="12" r="7.5" />
          <circle cx="12" cy="12" r="1.6" fill="currentColor" />
        </svg>
      );
  }
}

function clock(sec: number): string {
  const m = Math.floor(sec / 60);
  return `${m}:${String(sec % 60).padStart(2, '0')}`;
}

/** The alert at the top of the screen while a disaster or raid is coming or under way. */
export function HazardBanner(): JSX.Element | null {
  const h = ui.hazard.value;
  if (!h || ui.council.value) return null;
  const warning = h.phase === 'warning';
  return (
    <div class={`hazard-banner kind-${h.kind}${warning ? ' is-warning' : ' is-active'}`} role="alert">
      <span class="hazard-icon">
        <HazardIcon kind={h.kind} />
      </span>
      <div class="hazard-text">
        <div class="hazard-kicker">{warning ? (h.kind === 'raid' ? 'Air defence' : 'Disaster warning') : HAZARD_NAMES[h.kind]}</div>
        <div class="hazard-title">{h.title}</div>
        <div class="hazard-detail">{h.detail}</div>
      </div>
      <div class="hazard-side">
        {warning && (
          <div class="hazard-count" aria-label={`${h.seconds} seconds`}>
            <span class="muted">{h.kind === 'raid' ? 'Arrives in' : 'Strikes in'}</span>
            <strong>{clock(h.seconds)}</strong>
          </div>
        )}
        <button type="button" class="btn" onClick={() => actions.lookAt(h.x, h.z)}>
          Show me
        </button>
      </div>
    </div>
  );
}

/** A play icon: a reward needs a short video. */
export function IconVideo(): JSX.Element {
  return (
    <svg width="13" height="13" viewBox="0 0 14 14" fill="currentColor" aria-hidden="true">
      <rect x="0.8" y="2.2" width="12.4" height="9.6" rx="2.2" fill="none" stroke="currentColor" stroke-width="1.4" />
      <path d="M5.6 4.9v4.2L9.2 7z" />
    </svg>
  );
}

/** Clearing the rubble at once: pay for it, or (on a portal) watch a video. */
export function RubbleActions(props: { video?: boolean } = {}): JSX.Element | null {
  const r = ui.rubble.value;
  if (!r) return null;
  const ads = ui.ads.value;
  return (
    <div class="btn-row rubble-actions">
      <button type="button" class="btn" disabled={!ui.sandbox.value && ui.funds.value < r.cost} onClick={() => actions.clearRubble(false)}>
        Clear rubble now · ${r.cost.toLocaleString('en-US')}
      </button>
      {ads.on && props.video !== false && (
        <button type="button" class="btn video-btn" disabled={ads.blocked} title={ads.blocked ? 'Videos are blocked by an ad blocker' : 'Watch a short video to clear the rubble free'} onClick={() => actions.clearRubble(true)}>
          <IconVideo /> {ads.blocked ? 'Free with a video (blocked by your ad blocker)' : 'Clear free with a video'}
        </button>
      )}
    </div>
  );
}

/** A reminder while rubble lies about: it clears on its own, or at once with the buttons. */
export function RubbleCard(): JSX.Element | null {
  const r = ui.rubble.value;
  if (!r || ui.hazardReport.value || ui.hazard.value) return null;
  return (
    <div class="panel rubble-card">
      <div>
        <strong>Rubble on {r.lots} lot{r.lots === 1 ? '' : 's'}</strong>
        <div class="muted">It clears on its own in a few hours, then the land is rebuilt.</div>
      </div>
      <RubbleActions video={false} />
    </div>
  );
}

/** What the last disaster cost, and what would have helped. */
export function HazardReportCard(): JSX.Element | null {
  const r = ui.hazardReport.value;
  if (!r || ui.council.value || ui.hazard.value) return null;
  return (
    <aside class={`panel hazard-report kind-${r.kind}${r.good ? ' is-good' : ''}`} aria-label="Disaster report">
      <div class="panel-head">
        <span class="hazard-icon">
          <HazardIcon kind={r.kind} size={18} />
        </span>
        <h2>{r.title}</h2>
        <button type="button" class="icon-btn" aria-label="Close the report" onClick={() => actions.dismissHazardReport()}>
          ×
        </button>
      </div>
      <ul class="hazard-lines">
        {r.lines.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
      <p class="hazard-tip">{r.tip}</p>
      <RubbleActions />
      <div class="btn-row">
        <button
          type="button"
          class="btn"
          onClick={() => {
            ui.bankTab.value = 'departments';
            ui.showBudget.value = true;
            actions.dismissHazardReport();
          }}
        >
          Department budgets
        </button>
      </div>
    </aside>
  );
}

function DeptSliders(): JSX.Element | null {
  const d = ui.departments.value;
  if (!d) return null;
  return (
    <div class="depts">
      {DEPARTMENTS.map((spec, i) => {
        const share = d.shares[i]!;
        const ratio = d.ratios[i] ?? 1;
        const tone = ratio < 0.75 ? 'bad' : ratio < 1 ? 'warn' : ratio > 1.4 ? 'great' : 'good';
        const label = ratio < 0.75 ? 'Underfunded' : ratio < 1 ? 'Stretched' : ratio > 1.4 ? 'Generous' : 'Funded';
        return (
          <div class={`dept dept-${spec.id}`} key={spec.id}>
            <div class="dept-head">
              <span class="dept-name">{spec.name}</span>
              <span class={`dept-tag tone-${tone}`}>{label}</span>
            </div>
            <label class="dept-row">
              <input
                type="range"
                min={spec.min}
                max={spec.max}
                step="1"
                value={share}
                aria-label={`${spec.name}, percent of income`}
                onInput={(e) => actions.setDepartment(i, Number((e.target as HTMLInputElement).value))}
              />
              <output>{share}%</output>
              <span class="dept-amount muted">{usd(d.amounts[i] ?? 0)}/h</span>
            </label>
            <div class="dept-blurb muted">
              {spec.blurb} Minimum {spec.min}%, recommended {spec.recommended}%.
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** The City Bank's Departments tab. */
export function BankDepartments(): JSX.Element | null {
  const d = ui.departments.value;
  if (!d) return null;
  const total = d.shares.reduce((a, x) => a + x, 0);
  const pct = (x: number): string => `${Math.round(x * 100)}%`;
  return (
    <>
      <section>
        <p class="muted menu-note">
          Every department takes a share of the city's hourly income. The law sets a minimum for each; above it, spend what you think the city needs. Now: {total}% of income,{' '}
          {usd(d.amounts.reduce((a, x) => a + x, 0))} an hour.
        </p>
        <DeptSliders />
      </section>
      <section>
        <h3 class="label">What it buys</h3>
        <div class="ledger-row">
          <span>Happiness from departments</span>
          <span class={d.mood >= 0 ? 'good' : 'bad'}>{`${d.mood >= 0 ? '+' : ''}${d.mood} points`}</span>
        </div>
        <div class="ledger-row">
          <span>Taxpayers deliver (from happiness)</span>
          <span class={d.prosperity >= 1 ? 'good' : 'bad'}>{pct(d.prosperity)}</span>
        </div>
        <div class="ledger-row">
          <span>Disaster warning</span>
          <span>{d.disasterWarning} s</span>
        </div>
        <div class="ledger-row">
          <span>Disaster readiness</span>
          <span>{pct(d.preparedness)}</span>
        </div>
        <div class="ledger-row">
          <span>Raid warning (radar)</span>
          <span>{d.raidWarning} s</span>
        </div>
        <div class="ledger-row">
          <span>Drones shot down</span>
          <span class={d.intercept >= 0.6 ? 'good' : 'bad'}>
            about {pct(d.intercept)}
            {d.bases > 0 ? ` (${d.bases} base${d.bases === 1 ? '' : 's'})` : ''}
          </span>
        </div>
        {d.bases === 0 && <p class="muted menu-note">An air defence base (Civic, from 1,500 residents) adds radar and missile batteries; the army headquarters makes the defence budget go further.</p>}
      </section>
      <section>
        <h3 class="label">Disasters and raids</h3>
        {d.history.length === 0 && <p class="muted menu-note">None yet. Cities of a few hundred residents start to face them.</p>}
        {d.history.slice(0, 6).map((r) => (
          <div class="hazard-history" key={r.id}>
            <span class="hazard-icon small">
              <HazardIcon kind={r.kind} size={15} />
            </span>
            <span>{HAZARD_NAMES[r.kind]}</span>
            <span class={r.destroyed > 0 ? 'bad' : 'good'}>
              {r.kind === 'raid' ? `${r.intercepted}/${r.drones} shot down, ` : ''}
              {r.destroyed > 0 ? `${r.destroyed} lost` : 'no losses'}
            </span>
          </div>
        ))}
        <label class="check">
          <input type="checkbox" checked={ui.disastersOn.value} onChange={(e) => actions.setDisasters((e.target as HTMLInputElement).checked)} />
          <span>Disasters and raids happen in this city</span>
        </label>
      </section>
    </>
  );
}

/** Each January: the year's budget session. */
export function BudgetReviewCard(): JSX.Element | null {
  const year = ui.budgetReview.value;
  if (year === null || ui.council.value || ui.hazard.value) return null;
  return (
    <aside class="panel budget-review" aria-label={`Budget ${year}`}>
      <div class="panel-head">
        <h2>Budget session {year}</h2>
      </div>
      <p class="muted menu-note">A new year: set what each department gets from the city's income. Cuts below the recommended share make residents unhappy, and a happy city pays more tax.</p>
      <DeptSliders />
      <div class="btn-row">
        <button type="button" class="btn btn-wide" onClick={() => actions.reviewBudget()}>
          Approve the {year} budget
        </button>
      </div>
    </aside>
  );
}
