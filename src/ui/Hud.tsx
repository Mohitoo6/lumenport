import { render, type JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { aiStatus } from '../game/council/llm';
import { AiKeyPanel } from './AiKeyPanel';
import { AccountPanel, ResumeCard, SignInNudge } from './AccountPanel';
import { GAME_NAME, Loading } from './Intro';
import { DEBT_SERVICE_LIMIT, LOAN_TIERS, creditRating } from '../sim/economy/budget';
import { OVERLAYS } from '../render/overlays/dataOverlay';
import { CitizenFeed, CouncilChamber, IssuesMenu, MinisterRequestCard } from './council/Council';
import { Inspector } from './council/Inspector';
import { CHALLENGES } from '../game/challenges';
import { BankDepartments, BudgetReviewCard, HazardBanner, HazardReportCard, IconVideo, RubbleCard } from './Hazards';
import { AssistantButton, AssistantPanel } from './assistant/Assistant';
import { CAMPUS_FACILITIES, CIVIC_FACILITIES, FACILITIES, FacilityKind, LANDMARK_FACILITIES, POWER_FACILITIES, SERVICE_FACILITIES, TRANSIT_FACILITIES, WATER_FACILITIES } from '../sim/facilities';
import type { Speed } from '../sim/state';
import {
  IconAvenue,
  IconBolt,
  IconBulldoze,
  IconClose,
  IconCurve,
  IconDrop,
  IconErase,
  IconFactory,
  IconFast,
  IconFaster,
  IconHelp,
  IconHome,
  IconLayers,
  IconMenu,
  IconMist,
  IconMoon,
  IconRain,
  IconPause,
  IconPlay,
  IconRoad,
  IconShield,
  IconShop,
  IconStraight,
  IconSun,
  IconWarn,
} from './icons';
import { actions, saveScrollMode, ui } from './store';
import { QUALITY, type QualityId } from '../render/quality';

const QUALITY_NOTE: Record<QualityId, string> = {
  saver: 'Lowest heat and battery use: 30 frames a second, lower resolution, simpler shading.',
  balanced: 'Full detail while you play; fewer frames while the view is still. Recommended for laptops.',
  high: 'Full detail at all times. Best on desktops or laptops with a fan.',
};

const SPEEDS: Array<{ speed: Speed; label: string; icon: () => JSX.Element; key: string }> = [
  { speed: 0, label: 'Pause', icon: () => <IconPause />, key: 'Space' },
  { speed: 1, label: 'Normal speed: a game hour takes a minute', icon: () => <IconPlay />, key: '1' },
  { speed: 2, label: 'Fast: twice as quick', icon: () => <IconFast />, key: '2' },
  { speed: 3, label: 'Fastest: four times as quick, a day in six minutes', icon: () => <IconFaster />, key: '3' },
];

const TIME_LABEL = { auto: 'Auto', day: 'Day', night: 'Night' } as const;

const usd = (n: number): string => `${n < 0 ? '-' : ''}$${Math.abs(Math.round(n)).toLocaleString('en-US')}`;

function DemandBars(): JSX.Element {
  const d = ui.demand.value;
  const names = ['Residential', 'Commercial', 'Industrial'];
  return (
    <div class="demand" role="img" aria-label={`Demand: ${names.map((n, i) => `${n} ${Math.round(d[i]! * 100)}%`).join(', ')}`}>
      {d.map((v, i) => (
        <div class={`demand-bar ${ZONE_CLASS[i + 1]}`} key={i} title={`${names[i]} demand ${Math.round(v * 100)}%`}>
          <span style={{ height: `${Math.abs(v) * 50}%`, [v >= 0 ? 'bottom' : 'top']: '50%' }} />
        </div>
      ))}
    </div>
  );
}

function Stats(): JSX.Element {
  const net = ui.budget.value.net;
  const sandbox = ui.sandbox.value;
  return (
    <div class="panel stats">
      <button type="button" class={`stat stat-btn${ui.showBudget.value ? ' is-open' : ''}`} title="City Bank (B)" aria-expanded={ui.showBudget.value} onClick={() => (ui.showBudget.value = !ui.showBudget.value)}>
        <span class="label">Funds</span>
        <span class="stat-value">{sandbox ? 'Unlimited' : usd(ui.funds.value)}</span>
        {!sandbox && <span class={`stat-sub ${net >= 0 ? 'good' : 'bad'}`}>{`${net >= 0 ? '+' : ''}${usd(net)} / hour`}</span>}
      </button>
      <div class="stat">
        <span class="label">Population</span>
        <span class="stat-value">{ui.population.value.toLocaleString('en-US')}</span>
      </div>
      <div class="stat">
        <span class="label">Happiness</span>
        <span class={`stat-value ${ui.happiness.value >= 0.5 ? 'good' : 'bad'}`}>{`${Math.round(ui.happiness.value * 100)}%`}</span>
      </div>
      <div class="stat">
        <span class="label">Demand</span>
        <DemandBars />
      </div>
    </div>
  );
}

const money = (n: number): string => `$${n.toLocaleString('en-US')}`;

/** The goal being worked on: what to do, how far along, and the grant it pays. */
function GoalCard(): JSX.Element | null {
  const g = ui.goal.value;
  if (!g) return null;
  const share = g.target > 0 ? g.now / g.target : 0;
  const counted = g.target > 1;
  if (ui.goalCollapsed.value) {
    return (
      <button type="button" class="panel goal goal-mini" title={`${g.title}. ${g.hint}`} onClick={() => (ui.goalCollapsed.value = false)}>
        <span class="goal-step">
          Goal {g.index + 1}/{g.total}
        </span>
        <span class="goal-mini-title">{g.title}</span>
        <span class="goal-ring" style={{ background: `conic-gradient(var(--accent) ${Math.round(share * 100)}%, rgba(255, 255, 255, 0.15) 0)` }} aria-hidden="true" />
      </button>
    );
  }
  return (
    <section class="panel goal" aria-label="Current goal">
      <div class="goal-head">
        <span class="goal-step">
          Goal {g.index + 1} of {g.total}
        </span>
        {g.reward > 0 && <span class="goal-reward">+{money(g.reward)}</span>}
        <button type="button" class="icon-btn" aria-label="Minimise goal" title="Minimise" onClick={() => (ui.goalCollapsed.value = true)}>
          <IconClose size={11} />
        </button>
      </div>
      <div class="goal-title">{g.title}</div>
      <div class="goal-hint">{g.hint}</div>
      {counted && (
        <div class="goal-progress">
          <div class="goal-track">
            <span style={{ width: `${Math.min(100, share * 100)}%` }} />
          </div>
          <span class="goal-count">
            {g.now.toLocaleString('en-US')} / {g.target.toLocaleString('en-US')}
          </span>
        </div>
      )}
    </section>
  );
}

/** A short banner when a goal is reached. */
function GoalBanner(): JSX.Element | null {
  const b = ui.goalBanner.value;
  // A disaster alert takes the same spot and matters more.
  if (!b || ui.hazard.value) return null;
  return (
    <div class="goal-banner" role="status">
      <Confetti />
      <div class="goal-banner-kicker">Goal reached</div>
      <div class="goal-banner-title">{b.title}</div>
      <div class="goal-banner-sub">
        {b.reward > 0 ? `City grant ${money(b.reward)}. ` : ''}
        {b.next ? `Next: ${b.next}` : 'Every goal is done: the city is yours.'}
      </div>
    </div>
  );
}

const CONFETTI = ['#ffb454', '#73d391', '#5b9bff', '#ff7262', '#c49bff', '#ffe066'];

/** A burst of confetti behind the goal banner. */
function Confetti(): JSX.Element {
  return (
    <div class="confetti" aria-hidden="true">
      {Array.from({ length: 28 }, (_, i) => (
        <i
          key={i}
          style={{
            '--x': `${((i * 37) % 100) - 50}`,
            '--d': `${(i % 7) * 0.06}s`,
            '--r': `${(i * 53) % 360}deg`,
            background: CONFETTI[i % CONFETTI.length],
          }}
        />
      ))}
    </div>
  );
}

/** "New: Hospital, Police headquarters": the city has grown big enough for them. */
function UnlockBanner(): JSX.Element | null {
  const u = ui.unlocked.value;
  if (!u || ui.goalBanner.value || ui.hazard.value) return null;
  return (
    <div class="goal-banner unlock-banner" role="status">
      <Confetti />
      <div class="goal-banner-kicker">New buildings unlocked</div>
      <div class="goal-banner-title">{u.names.join(', ')}</div>
      <div class="goal-banner-sub">Your city has grown big enough for them. Find them in the toolbar.</div>
    </div>
  );
}

function Stars(props: { n: number; of?: number }): JSX.Element {
  const of = props.of ?? 3;
  return (
    <span class="stars" aria-label={`${props.n} of ${of} stars`}>
      {Array.from({ length: of }, (_, i) => (
        <i key={i} class={i < props.n ? 'on' : ''}>
          ★
        </i>
      ))}
    </span>
  );
}

/** The challenge under way: the goal, the clock and the progress. */
function ChallengeCard(): JSX.Element | null {
  const c = ui.challenge.value;
  if (!c) return null;
  const left = Math.ceil(c.hoursLeft);
  return (
    <section class="panel goal challenge-card" aria-label="Challenge">
      <div class="goal-head">
        <span class="goal-step">Challenge</span>
        <span class="challenge-clock">{left} h left</span>
      </div>
      <div class="goal-title">{c.title}</div>
      <div class="goal-hint">{c.line}</div>
      <div class="goal-progress">
        <div class="goal-track">
          <span style={{ width: `${Math.round(Math.min(1, c.progress) * 100)}%` }} />
        </div>
      </div>
    </section>
  );
}

/** A challenge's end: the stars, and what next. */
function ChallengeResult(): JSX.Element | null {
  const r = ui.challengeResult.value;
  if (!r) return null;
  return (
    <div class="welcome-backdrop" role="dialog" aria-modal="true" aria-label={`${r.title} result`}>
      <div class="panel welcome challenge-result">
        <div class="welcome-kicker">Challenge {r.stars > 0 ? 'complete' : 'failed'}</div>
        <h1>{r.title}</h1>
        <div class="big-stars">
          <Stars n={r.stars} />
        </div>
        <p>{r.text}</p>
        <div class="btn-row challenge-buttons">
          <button type="button" class="welcome-go" onClick={() => actions.endChallenge('again')}>
            Try again
          </button>
          <button type="button" class="btn" onClick={() => actions.endChallenge('back')}>
            Back to my city
          </button>
          <button type="button" class="btn" onClick={() => actions.endChallenge('stay')}>
            Keep playing this one
          </button>
        </div>
      </div>
    </div>
  );
}

/** The challenge list, in the menu. */
function ChallengeList(): JSX.Element {
  const best = ui.challengeStars.value;
  return (
    <section>
      <h3 class="label">Challenges</h3>
      {CHALLENGES.map((c) => (
        <div class="loan challenge-row" key={c.id}>
          <div>
            <div>
              {c.title} <Stars n={best[c.id] ?? 0} />
            </div>
            <div class="muted">{c.brief}</div>
          </div>
          <button type="button" class="btn" onClick={() => actions.startChallenge(c.id)}>
            Play
          </button>
        </div>
      ))}
      <p class="muted menu-note">Your own city is kept in Autosave while you play a challenge.</p>
    </section>
  );
}

function Alerts(): JSX.Element | null {
  const list = ui.alerts.value;
  return (
    <div class="left-stack">
      {ui.challenge.value ? <ChallengeCard /> : <GoalCard />}
      <RubbleCard />
      {list.length > 0 && (
        <ul class="alerts" aria-live="polite">
          {list.map((a) => (
            <li key={a}>
              <IconWarn size={13} />
              {a}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Meter(props: { label: string; supply: number; demand: number; unit: string }): JSX.Element {
  const { supply, demand } = props;
  const ratio = supply > 0 ? Math.min(1, demand / supply) : demand > 0 ? 1 : 0;
  const tone = supply === 0 || demand > supply ? 'bad' : ratio > 0.9 ? 'warn' : 'good';
  const fmt = (n: number): string => (n >= 100 ? Math.round(n).toLocaleString('en-US') : n.toFixed(1));
  return (
    <div class="meter">
      <div class="meter-head">
        <span>{props.label}</span>
        <span class="muted">{`${fmt(demand)} / ${fmt(supply)} ${props.unit}`}</span>
      </div>
      <div class="meter-track">
        <span class={`tone-${tone}`} style={{ width: `${ratio * 100}%` }} />
      </div>
    </div>
  );
}

/** The treasury over the last game hours, as a small area chart. */
function FundsChart(): JSX.Element {
  const pts = [...ui.fundsHistory.value, ui.funds.value];
  if (pts.length < 3) return <p class="muted menu-note">The chart fills in as the hours pass: one point at the end of each game hour.</p>;
  const W = 272;
  const H = 74;
  // Scale to the range the treasury actually moved in (at least 2% of it), so small
  // changes on a big balance still show.
  const min = Math.min(...pts);
  const max = Math.max(...pts);
  const span = Math.max(max - min, Math.abs(max) * 0.02, 200);
  const mid = (min + max) / 2;
  const lo = mid - span * 0.6;
  const hi = mid + span * 0.6;
  const x = (i: number): number => (i / (pts.length - 1)) * W;
  const y = (v: number): number => H - 4 - ((v - lo) / (hi - lo)) * (H - 10);
  const line = pts.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('');
  const rising = pts[pts.length - 1]! >= pts[0]!;
  return (
    <div class="bank-chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Treasury over the last ${pts.length - 1} hours, from ${usd(pts[0]!)} to ${usd(pts[pts.length - 1]!)}`}>
        {lo < 0 && hi > 0 && <line x1="0" x2={W} y1={y(0)} y2={y(0)} class="bank-zero" />}
        <path d={`${line}L${W} ${H}L0 ${H}Z`} class={`bank-area ${rising ? 'up' : 'down'}`} />
        <path d={line} class={`bank-line ${rising ? 'up' : 'down'}`} />
        <circle cx={x(pts.length - 1)} cy={y(pts[pts.length - 1]!)} r="3" class={`bank-dot ${rising ? 'up' : 'down'}`} />
      </svg>
      <div class="bank-chart-foot muted">
        <span>{pts.length - 1} hours ago</span>
        <span>now</span>
      </div>
    </div>
  );
}

/** Money in against money out this hour, as two bars. */
function Flow(): JSX.Element {
  const b = ui.budget.value;
  const max = Math.max(1, b.income, b.expense);
  return (
    <div class="bank-flow">
      <div class="bank-flow-row">
        <span>In</span>
        <span class="bank-bar">
          <i class="in" style={{ width: `${(b.income / max) * 100}%` }} />
        </span>
        <span class="good">{usd(b.income)}</span>
      </div>
      <div class="bank-flow-row">
        <span>Out</span>
        <span class="bank-bar">
          <i class="out" style={{ width: `${(b.expense / max) * 100}%` }} />
        </span>
        <span class="bad">{usd(b.expense)}</span>
      </div>
    </div>
  );
}

function BankAccount(): JSX.Element {
  const b = ui.budget.value;
  const loans = ui.loans.value;
  const rating = creditRating({ population: ui.population.value, income: b.income, net: b.net, loans });
  let debt = 0;
  for (const l of loans) debt += l.payment * l.hoursLeft;
  const runway = b.net < 0 && ui.funds.value > 0 ? Math.floor(ui.funds.value / -b.net) : null;
  return (
    <>
      <section>
        <h3 class="label">Treasury, last day</h3>
        <FundsChart />
      </section>
      <section>
        <h3 class="label">This hour</h3>
        <Flow />
        {runway !== null && <p class="bank-warn">At this rate the treasury runs out in about {runway} hours.</p>}
        {b.net < 0 && ui.funds.value <= 0 && <p class="bank-warn">The treasury is empty: services are underfunded and residents are unhappy until the books balance.</p>}
      </section>
      <GrantOffer />
      <section>
        <h3 class="label">Credit</h3>
        <div class="bank-credit">
          <span class={`bank-grade g-${rating.grade === '-' ? 'none' : rating.grade}`}>{rating.grade}</span>
          <div>
            <div>{rating.label}</div>
            <div class="muted">
              {loans.length
                ? `Repayments take ${Math.round(rating.share * 100)}% of hourly income (the bank allows ${Math.round(DEBT_SERVICE_LIMIT * 100)}%). Still owed: ${usd(debt)}.`
                : 'No loans. The bank lends by city size and income.'}
            </div>
          </div>
        </div>
      </section>
    </>
  );
}

/** On a portal: a city grant for watching a short video (the bank's loans are the other way to raise money). */
function GrantOffer(): JSX.Element | null {
  const a = ui.ads.value;
  if (!a.on || ui.sandbox.value) return null;
  const wait = a.grantReadyIn;
  return (
    <section class="grant">
      <h3 class="label">City grant</h3>
      <p class="muted menu-note">A grant from the state, for watching a short video. Or borrow from the bank in the Loans tab.</p>
      <button type="button" class="btn video-btn" disabled={a.blocked || wait > 0} onClick={() => actions.adGrant()}>
        <IconVideo />{' '}
        {a.blocked ? 'Unavailable: videos are blocked by your ad blocker' : wait > 0 ? `Next grant in ${Math.floor(wait / 60)}:${String(wait % 60).padStart(2, '0')}` : `Watch a video: +${usd(a.grant)}`}
      </button>
    </section>
  );
}

function BankLoans(): JSX.Element {
  const loans = ui.loans.value;
  return (
    <section>
      <p class="muted menu-note loan-rules">
        The bank lends by city size and lets repayments take at most {Math.round(DEBT_SERVICE_LIMIT * 100)}% of hourly income. Each loan held raises the next one's interest.
      </p>
      {LOAN_TIERS.map((t, i) => {
        const taken = loans.find((l) => l.tier === i);
        const offer = ui.loanOffers.value[i];
        const terms = offer ? `${usd(offer.payment)} an hour for ${t.hours} hours (${(offer.rate * 100).toFixed(0)}%)` : `${t.hours} hours`;
        return (
          <div class={`loan${!taken && offer && !offer.ok ? ' is-refused' : ''}`} key={i}>
            <div class="loan-body">
              <div>{usd(t.amount)}</div>
              <div class="muted">{taken ? `${taken.hoursLeft} payments of ${usd(taken.payment)} left` : offer && !offer.ok ? offer.reason : terms}</div>
              {taken && (
                <span class="bank-bar repaid" title={`${Math.round((1 - taken.hoursLeft / t.hours) * 100)}% repaid`}>
                  <i style={{ width: `${(1 - taken.hoursLeft / t.hours) * 100}%` }} />
                </span>
              )}
            </div>
            <button type="button" class="btn" disabled={!!taken || !offer?.ok} onClick={() => actions.takeLoan(i)}>
              {taken ? 'Active' : 'Borrow'}
            </button>
          </div>
        );
      })}
    </section>
  );
}

function BankBudget(): JSX.Element {
  const b = ui.budget.value;
  const tax = ui.tax.value;
  const row = (label: string, value: number, sign: 1 | -1): JSX.Element => (
    <div class="ledger-row" key={label}>
      <span>{label}</span>
      <span class={value === 0 ? 'muted' : sign > 0 ? 'good' : 'bad'}>{value === 0 ? '$0' : `${sign > 0 ? '+' : '-'}${usd(value)}`}</span>
    </div>
  );
  const zones = ['Residential', 'Commercial', 'Industrial'];
  return (
    <>
      <section>
        <h3 class="label">Taxes</h3>
        {zones.map((z, i) => (
          <label class={`tax ${ZONE_CLASS[i + 1]}`} key={z}>
            <span>{z}</span>
            <input type="range" min="0" max="20" step="1" value={tax[i]} onInput={(e) => actions.setTax(i + 1, Number((e.target as HTMLInputElement).value))} />
            <output>{tax[i]}%</output>
          </label>
        ))}
      </section>

      <section>
        <h3 class="label">This hour, as things stand</h3>
        <p class="muted menu-note">
          Happiness {Math.round(ui.happiness.value * 100)}: taxpayers deliver {Math.round(b.prosperity * 100)}% of their tax. A happier city earns more.
        </p>
        {row('Residential tax', b.taxR, 1)}
        {row('Commercial tax', b.taxC, 1)}
        {row('Industrial tax', b.taxI, 1)}
        {(b.fares > 0 || b.transit > 0) && row('Transit fares', b.fares, 1)}
        {b.airport > 0 && row('Airport: trade, travel, tourists', b.airport, 1)}
        {b.tourism > 0 && row('Tourism: visitors to the landmarks', b.tourism, 1)}
        {row('Road upkeep', b.roads, -1)}
        {row('Utilities', b.utilities, -1)}
        {row('Services', b.services, -1)}
        {(b.fares > 0 || b.transit > 0) && row('Transit upkeep', b.transit, -1)}
        {row('Loan payments', b.loans, -1)}
        {row('Departments (defence, disasters, schools, health, cleaning)', b.departments, -1)}
        <div class="ledger-row total">
          <span>Net</span>
          <span class={b.net >= 0 ? 'good' : 'bad'}>{`${b.net >= 0 ? '+' : ''}${usd(b.net)}`}</span>
        </div>
      </section>

      <section>
        <h3 class="label">Utilities</h3>
        <Meter label="Power" supply={ui.power.value[0]} demand={ui.power.value[1]} unit="MW" />
        <Meter label="Water" supply={ui.water.value[0]} demand={ui.water.value[1]} unit="units" />
      </section>
    </>
  );
}

const BANK_TABS = [
  ['account', 'Account'],
  ['loans', 'Loans'],
  ['budget', 'Budget'],
  ['departments', 'Departments'],
] as const;

/** The City Bank (B, or click the funds): the treasury, loans and the hourly budget. */
function BudgetPanel(): JSX.Element | null {
  if (!ui.showBudget.value) return null;
  const b = ui.budget.value;
  const sandbox = ui.sandbox.value;
  const tab = ui.bankTab.value;
  const rating = creditRating({ population: ui.population.value, income: b.income, net: b.net, loans: ui.loans.value });
  return (
    <aside class="panel budget bank" aria-label="City Bank">
      <div class="panel-head">
        <h2>City Bank</h2>
        <button type="button" class="icon-btn" aria-label="Close the bank" onClick={() => (ui.showBudget.value = false)}>
          <IconClose size={12} />
        </button>
      </div>

      <div class="bank-card">
        <div class="bank-card-top">
          <span class="bank-name">{GAME_NAME} City Bank</span>
          <span class="bank-chip" aria-hidden="true" />
        </div>
        <div class="bank-label">Treasury</div>
        <div class="bank-balance">{sandbox ? 'Unlimited' : usd(ui.funds.value)}</div>
        <div class="bank-card-foot">
          <span class={b.net >= 0 ? 'good' : 'bad'}>{`${b.net >= 0 ? '+' : ''}${usd(b.net)} / hour`}</span>
          <span class="bank-card-grade">Credit {rating.grade}</span>
        </div>
      </div>

      <div class="seg seg-wide bank-tabs" role="tablist" aria-label="Bank">
        {BANK_TABS.map(([id, label]) => (
          <button type="button" role="tab" key={id} class={tab === id ? 'is-on' : ''} aria-selected={tab === id} onClick={() => (ui.bankTab.value = id)}>
            {label}
            {id === 'loans' && ui.loans.value.length > 0 ? ` (${ui.loans.value.length})` : ''}
          </button>
        ))}
      </div>

      {tab === 'account' && <BankAccount />}
      {tab === 'loans' && <BankLoans />}
      {tab === 'budget' && <BankBudget />}
      {tab === 'departments' && <BankDepartments />}
    </aside>
  );
}

function Views(): JSX.Element {
  const current = OVERLAYS.find((o) => o.id === ui.overlay.value)!;
  const open = ui.showViews.value;
  return (
    <div class="views">
      <button type="button" class={`panel views-btn${current.id !== 'none' ? ' is-on' : ''}`} aria-expanded={open} title="Data views (V)" onClick={() => (ui.showViews.value = !open)}>
        <IconLayers />
        <span>{current.id === 'none' ? 'Views' : current.name}</span>
      </button>
      {current.id !== 'none' && (
        <div class="panel legend" aria-label={`${current.name} legend`}>
          <span>{current.low}</span>
          <i style={{ background: current.gradient }} />
          <span>{current.high}</span>
        </div>
      )}
      {open && (
        <div class="panel views-menu" role="menu">
          {OVERLAYS.map((o) => (
            <button
              type="button"
              role="menuitemradio"
              aria-checked={o.id === current.id}
              class={o.id === current.id ? 'is-active' : ''}
              key={o.id}
              onClick={() => {
                actions.setOverlay(o.id);
                ui.showViews.value = false;
              }}
            >
              {o.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const SLOTS: Array<[id: string, name: string]> = [
  ['autosave', 'Autosave'],
  ['slot1', 'Slot 1'],
  ['slot2', 'Slot 2'],
  ['slot3', 'Slot 3'],
];

function Menu(): JSX.Element | null {
  const [seed, setSeed] = useState('');
  const [sandbox, setSandbox] = useState(false);
  if (!ui.showMenu.value) return null;
  const saved = ui.saves.value;
  const when = (ms: number): string => new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  return (
    <aside class="panel menu" aria-label="Menu">
      <div class="panel-head">
        <h2>Menu</h2>
        <button type="button" class="icon-btn" aria-label="Close menu" onClick={() => (ui.showMenu.value = false)}>
          <IconClose size={12} />
        </button>
      </div>

      <section>
        <button
          type="button"
          class="btn btn-wide"
          onClick={() => {
            ui.showMenu.value = false;
            actions.photo(true);
          }}
        >
          Photo mode (H): take a picture of your city
        </button>
      </section>

      <section>
        <label class="check">
          <input type="checkbox" checked={!ui.muted.value} onChange={(e) => actions.setMuted(!(e.target as HTMLInputElement).checked)} />
          <span>Sound</span>
        </label>
        <label class="volume">
          <span>Volume</span>
          <input type="range" min="0" max="100" step="5" value={Math.round(ui.volumes.value.master * 100)} onInput={(e) => actions.setVolumes({ master: Number((e.target as HTMLInputElement).value) / 100 })} />
          <output>{Math.round(ui.volumes.value.master * 100)}</output>
        </label>
        <label class="volume">
          <span>Background (wind, city, rain)</span>
          <input type="range" min="0" max="100" step="5" value={Math.round(ui.volumes.value.ambience * 100)} onInput={(e) => actions.setVolumes({ ambience: Number((e.target as HTMLInputElement).value) / 100 })} />
          <output>{Math.round(ui.volumes.value.ambience * 100)}</output>
        </label>
      </section>

      <ChallengeList />

      <AccountPanel />

      <section>
        <h3 class="label">{ui.account.value.email ? 'Saved in this browser' : 'Saved cities'}</h3>
        {SLOTS.map(([id, name]) => {
          const meta = saved.find((m) => m.slot === id);
          return (
            <div class="loan" key={id}>
              <div>
                <div>{meta ? `${name}: ${meta.cityName}` : name}</div>
                <div class="muted">{meta ? `${meta.population.toLocaleString('en-US')} residents, saved ${when(meta.savedAt)}` : 'Empty'}</div>
              </div>
              <div class="btn-row">
                {id !== 'autosave' && (
                  <button type="button" class="btn" onClick={() => actions.save(id)}>
                    Save
                  </button>
                )}
                <button type="button" class="btn" disabled={!meta} onClick={() => actions.load(id)}>
                  Load
                </button>
              </div>
            </div>
          );
        })}
        <p class="muted menu-note">The city is also saved automatically every two minutes.</p>
      </section>

      <section>
        <h3 class="label">New city</h3>
        <label class="field">
          <span>Map seed</span>
          <input type="text" inputMode="numeric" placeholder="Random" value={seed} onInput={(e) => setSeed((e.target as HTMLInputElement).value.replace(/[^0-9]/g, '').slice(0, 9))} />
        </label>
        <label class="check">
          <input type="checkbox" checked={sandbox} onChange={(e) => setSandbox((e.target as HTMLInputElement).checked)} />
          <span>Sandbox: unlimited money, no utilities needed</span>
        </label>
        <button type="button" class="btn btn-wide" onClick={() => actions.newCity(seed ? Number(seed) : Math.floor(Math.random() * 1e9), sandbox)}>
          Start new city
        </button>
      </section>

      <section>
        <h3 class="label">Graphics</h3>
        <div class="seg seg-wide" role="group" aria-label="Graphics quality">
          {(Object.values(QUALITY) as Array<(typeof QUALITY)[keyof typeof QUALITY]>).map((q) => (
            <button type="button" key={q.id} class={ui.quality.value === q.id ? 'is-on' : ''} aria-pressed={ui.quality.value === q.id} onClick={() => actions.setQuality(q.id)}>
              {q.label}
            </button>
          ))}
        </div>
        <p class="muted menu-note">{QUALITY_NOTE[ui.quality.value]}</p>
      </section>

      <AiKeyPanel />

      <section>
        <h3 class="label">Scroll (trackpad or wheel)</h3>
        <div class="seg seg-wide" role="group" aria-label="What scrolling does">
          {(
            [
              ['auto', 'Auto'],
              ['pan', 'Move map'],
              ['zoom', 'Zoom'],
            ] as const
          ).map(([id, label]) => (
            <button type="button" key={id} class={ui.scrollMode.value === id ? 'is-on' : ''} aria-pressed={ui.scrollMode.value === id} onClick={() => saveScrollMode(id)}>
              {label}
            </button>
          ))}
        </div>
        <p class="muted menu-note">
          {ui.scrollMode.value === 'auto'
            ? 'Two-finger swipe moves the map, pinch zooms; a mouse wheel zooms.'
            : ui.scrollMode.value === 'pan'
              ? 'Scrolling moves the map; pinch (or Ctrl + scroll) zooms.'
              : 'Scrolling always zooms; drag the map to move it.'}
        </p>
      </section>

      {ui.menuNote.value && (
        <p class="menu-status" role="status">
          {ui.menuNote.value}
        </p>
      )}
      <p class="muted menu-note legal">
        <a href={PRIVACY_URL} target="_blank" rel="noopener">
          Privacy policy and terms
        </a>
      </p>
    </aside>
  );
}

function Inspect(): JSX.Element | null {
  const d = ui.inspect.value;
  if (!d) return null;
  return (
    <aside class="panel inspect" aria-label="Selected building">
      <div class="panel-head">
        <h2>{d.title}</h2>
        <button type="button" class="icon-btn" aria-label="Close" onClick={() => actions.closeInspect()}>
          <IconClose size={12} />
        </button>
      </div>
      <div class="muted inspect-sub">{d.subtitle}</div>
      {d.rows.map(([label, value, tone]) => (
        <div class="ledger-row" key={label + value}>
          <span class="muted">{label}</span>
          <span class={tone ?? ''}>{value}</span>
        </div>
      ))}
    </aside>
  );
}

/** The season and the weather it has brought, with what that does to the city. */
function Weather(): JSX.Element {
  const w = ui.weather.value;
  const raining = w.rain > 0.12;
  const misty = w.mist > 0.3;
  const state = raining ? (w.rain > 0.6 ? 'Heavy rain' : 'Rain') : misty ? 'Mist' : ui.isNight.value ? 'Clear night' : 'Clear';
  return (
    <div class="panel weather" title={`${w.english}. ${w.effect}`} aria-label={`${w.english}, ${w.temperature} degrees, ${state.toLowerCase()}`}>
      {raining ? <IconRain /> : misty ? <IconMist /> : ui.isNight.value ? <IconMoon /> : <IconSun />}
      <span class="weather-text">
        <span class="weather-season">{w.english}</span>
        <span class="weather-now">
          {w.temperature}° {state.toLowerCase()}
        </span>
      </span>
    </div>
  );
}

function TopBar(): JSX.Element {
  return (
    <header class="topbar">
      <div class="panel city">
        <div class="city-name">{ui.cityName.value}</div>
        <div class="city-date">{ui.dateLabel.value}</div>
      </div>
      <div class="panel speed" role="group" aria-label="Game speed">
        {SPEEDS.map((s) => (
          <button
            key={s.speed}
            type="button"
            class={`speed-btn${ui.speed.value === s.speed ? ' is-active' : ''}`}
            title={`${s.label} (${s.key})`}
            aria-label={s.label}
            aria-pressed={ui.speed.value === s.speed}
            onClick={() => actions.setSpeed(s.speed)}
          >
            {s.icon()}
          </button>
        ))}
      </div>
      <Stats />
      <button type="button" class="panel clock" title={`The city's time of day. Light: ${TIME_LABEL[ui.timeMode.value]}. Click to keep daylight or night on screen; the clock and the traffic keep their real time.`} onClick={() => actions.cycleTimeMode()}>
        {ui.isNight.value ? <IconMoon /> : <IconSun />}
        <span class="clock-time">{ui.clock.value}</span>
        <span class="label">{TIME_LABEL[ui.timeMode.value]}</span>
      </button>
      <Weather />
      <IssuesMenu />
      <AssistantButton />
      <Views />
      <button type="button" class="panel tour-btn" title="City tour: drive through your city (T)" onClick={() => actions.toggleTour()}>
        <IconCar />
        <span>Tour</span>
      </button>
      <button
        type="button"
        class={`panel menu-btn${ui.showMenu.value ? ' is-on' : ''}`}
        aria-label="Menu"
        aria-expanded={ui.showMenu.value}
        title="Menu (M)"
        onClick={() => {
          ui.showMenu.value = !ui.showMenu.value;
          if (ui.showMenu.value) actions.refreshSaves();
        }}
      >
        <IconMenu />
      </button>
    </header>
  );
}

const HELP: Array<[string[], string]> = [
  [['Drag'], 'Move the map'],
  [['2-finger swipe'], 'Move (trackpad)'],
  [['Pinch', 'Wheel'], 'Zoom'],
  [['W', 'A', 'S', 'D'], 'Move'],
  [['Q', 'E'], 'Rotate'],
  [['R', 'F'], 'Tilt'],
  [['Right-drag'], 'Orbit'],
  [['Esc'], 'Cancel tool'],
  [['B'], 'City Bank'],
  [['V'], 'Data views'],
  [['M'], 'Menu, save and load'],
  [['I'], 'AI inspector'],
];

function Help(): JSX.Element {
  if (!ui.showHelp.value) {
    return (
      <button type="button" class="panel help-toggle" aria-label="Show camera controls" title="Camera controls" onClick={() => (ui.showHelp.value = true)}>
        <IconHelp />
      </button>
    );
  }
  return (
    <aside class="panel help">
      <div class="help-head">
        <span class="label">Camera</span>
        <button type="button" class="icon-btn" aria-label="Hide camera controls" onClick={() => (ui.showHelp.value = false)}>
          <IconClose size={12} />
        </button>
      </div>
      <dl>
        {HELP.map(([keys, what]) => (
          <div class="help-row" key={what}>
            <dt>
              {keys.map((k) => (
                <kbd key={k}>{k}</kbd>
              ))}
            </dt>
            <dd>{what}</dd>
          </div>
        ))}
      </dl>
    </aside>
  );
}

const ZONE_CLASS = ['', 'zone-r', 'zone-c', 'zone-i'];
const DENSITIES = ['Low', 'Medium', 'High'];

/**
 * The toolbar buttons each early goal needs: they pulse until the player picks them, so a
 * new player is shown where to click, not only told.
 */
const GOAL_BUTTONS: Record<string, string[]> = {
  street: ['Street'],
  homes: ['Homes'],
  power: ['Power'],
  water: ['Water'],
  jobs: ['Shops', 'Industry'],
  clinic: ['Services'],
  school: ['Services'],
  transit: ['Transit'],
  airport: ['Transit'],
};

function goalWants(label: string): boolean {
  const g = ui.goal.value;
  if (!g || ui.tool.value !== 'none') return false;
  return GOAL_BUTTONS[g.id]?.includes(label) ?? false;
}

function ToolButton(props: { active: boolean; label: string; hotkey?: string; onClick: () => void; children: JSX.Element; danger?: boolean; tone?: string }): JSX.Element {
  return (
    <button
      type="button"
      class={`tool-btn${props.active ? ' is-active' : ''}${props.danger ? ' is-danger' : ''}${props.tone ? ` ${props.tone}` : ''}${!props.active && goalWants(props.label) ? ' is-hinted' : ''}`}
      aria-pressed={props.active}
      title={props.hotkey ? `${props.label} (${props.hotkey})` : props.label}
      onClick={props.onClick}
    >
      {props.children}
      <span>{props.label}</span>
    </button>
  );
}

function IconTrain(props: { size?: number }): JSX.Element {
  const s = props.size ?? 18;
  return (
    <svg width={s} height={s} viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <rect x="4" y="2.5" width="10" height="10" rx="2.2" />
      <path d="M4 8h10M6.5 15.5l1.5-3M11.5 15.5l-1.5-3" />
      <circle cx="6.8" cy="10.3" r="0.6" fill="currentColor" />
      <circle cx="11.2" cy="10.3" r="0.6" fill="currentColor" />
    </svg>
  );
}

function IconCampus(props: { size?: number }): JSX.Element {
  const s = props.size ?? 18;
  return (
    <svg width={s} height={s} viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M2.5 15.5h13M4 15.5V8.5h3.5v7M10.5 15.5V3h3.5v12.5M5.5 11h.5M12 6h.5M12 9h.5M12 12h.5" />
    </svg>
  );
}

function IconUndo(): JSX.Element {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M6.5 4 3 7.5 6.5 11M3.5 7.5h7a4 4 0 0 1 0 8H8" />
    </svg>
  );
}

function IconCar(): JSX.Element {
  return (
    <svg width="16" height="16" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M3 11.5V9l1.6-3.6A1.5 1.5 0 0 1 6 4.5h6a1.5 1.5 0 0 1 1.4.9L15 9v2.5M2.5 11.5h13v2h-13zM3 9h12" />
      <circle cx="5.5" cy="13.5" r="1.3" />
      <circle cx="12.5" cy="13.5" r="1.3" />
    </svg>
  );
}

/** While driving: the speedometer, the street, and the tour's controls. */
function DrivePanel(): JSX.Element | null {
  const d = ui.drive.value;
  if (!d) return null;
  return (
    <div class="drive">
      <div class="panel drive-speed">
        <strong>{d.kmh}</strong>
        <span>km/h</span>
      </div>
      <div class="panel drive-info">
        <div class="drive-street">{d.street || '…'}</div>
        <div class="drive-keys muted">
          <kbd>W</kbd>
          <kbd>A</kbd>
          <kbd>S</kbd>
          <kbd>D</kbd> drive · <kbd>Shift</kbd> faster · <kbd>Space</kbd> brake · <kbd>C</kbd> camera · <kbd>P</kbd> autopilot
        </div>
        {d.blocked && <div class="drive-blocked">Something is in the way: back up with S.</div>}
      </div>
      <div class="panel drive-actions">
        <button type="button" class={`btn${d.auto ? ' is-on' : ''}`} onClick={() => actions.tourAuto()}>
          {d.auto ? 'Autopilot on' : 'Autopilot'}
        </button>
        <button type="button" class="btn" onClick={() => actions.tourView()}>
          {d.view === 'chase' ? 'Driver view' : 'Chase view'}
        </button>
        <button type="button" class="btn drive-exit" onClick={() => actions.toggleTour()}>
          End tour
        </button>
      </div>
    </div>
  );
}

function IconCivic(props: { size?: number }): JSX.Element {
  const s = props.size ?? 18;
  return (
    <svg width={s} height={s} viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M2.5 6.5 9 2.5l6.5 4M3.5 15.5h11M4.5 8v5.5M7.5 8v5.5M10.5 8v5.5M13.5 8v5.5M2.5 15.5h13" />
    </svg>
  );
}

function IconLandmark(props: { size?: number }): JSX.Element {
  const s = props.size ?? 18;
  return (
    <svg width={s} height={s} viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M9 2.5v2M7.6 3.8h2.8M7.5 7.2a1.5 1.5 0 1 1 3 0V9h-3zM8 9l-.6 3.5h3.2L10 9M5.5 15.5l1-3h5l1 3zM3.5 15.5h11" />
    </svg>
  );
}

function IconSquare(): JSX.Element {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-dasharray="2.4 1.8" aria-hidden="true">
      <rect x="2.5" y="2.5" width="11" height="11" rx="1" />
    </svg>
  );
}

function Toolbar(): JSX.Element {
  const tool = ui.tool.value;
  const road = ui.roadType.value;
  const mode = ui.roadMode.value;
  const hint = ui.hint.value;
  const zt = ui.zoneType.value;
  const zd = ui.zoneDensity.value;
  const fk = ui.facility.value;
  const group: readonly number[] = POWER_FACILITIES.includes(fk as never)
    ? POWER_FACILITIES
    : WATER_FACILITIES.includes(fk as never)
      ? WATER_FACILITIES
      : CAMPUS_FACILITIES.includes(fk as never)
        ? CAMPUS_FACILITIES
        : TRANSIT_FACILITIES.includes(fk as never)
          ? TRANSIT_FACILITIES
          : CIVIC_FACILITIES.includes(fk as never)
            ? CIVIC_FACILITIES
            : LANDMARK_FACILITIES.includes(fk as never)
              ? LANDMARK_FACILITIES
              : SERVICE_FACILITIES;
  const isPower = group === POWER_FACILITIES;
  const isWater = group === WATER_FACILITIES;
  const isService = group === SERVICE_FACILITIES;
  const isCampus = group === CAMPUS_FACILITIES;
  const isCivic = group === CIVIC_FACILITIES;
  const isLandmark = group === LANDMARK_FACILITIES;
  const isMetro = tool === 'metro' || (tool === 'place' && group === TRANSIT_FACILITIES);
  const zoneBtn = (type: number, label: string, icon: JSX.Element): JSX.Element => (
    <ToolButton
      tone={ZONE_CLASS[type]}
      active={tool === 'zone' && zt === type}
      label={label}
      onClick={() => (tool === 'zone' && zt === type ? actions.selectTool('none') : actions.setZone(type, type === 0 ? 1 : zd))}
    >
      {icon}
    </ToolButton>
  );
  return (
    <div class="dock">
      {hint && (
        <div class={`hint tone-${hint.tone}`} role="status">
          {hint.text}
        </div>
      )}
      {tool === 'road' && (
        <div class="panel options" role="group" aria-label="Road shape">
          <ToolButton active={mode === 'straight'} label="Straight" hotkey="C" onClick={() => actions.setRoadMode('straight')}>
            <IconStraight />
          </ToolButton>
          <ToolButton active={mode === 'curve'} label="Curved" hotkey="C" onClick={() => actions.setRoadMode('curve')}>
            <IconCurve />
          </ToolButton>
        </div>
      )}
      {tool === 'zone' && ui.alongRoad.value && (
        <div class="panel options" role="group" aria-label="Zone brush">
          <ToolButton active={ui.zoneMode.value === 'road'} label="Along road" onClick={() => actions.setZoneMode('road')}>
            <IconCurve />
          </ToolButton>
          <ToolButton active={ui.zoneMode.value === 'area'} label="Area" onClick={() => actions.setZoneMode('area')}>
            <IconSquare />
          </ToolButton>
        </div>
      )}
      {tool === 'zone' && zt !== 0 && (
        <div class="panel options" role="group" aria-label="Density">
          {DENSITIES.map((name, i) => (
            <ToolButton key={name} tone={ZONE_CLASS[zt]} active={zd === i + 1} label={`${name} density`} onClick={() => actions.setZone(zt, i + 1)}>
              <span class={`density-pips d${i + 1}`} aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
            </ToolButton>
          ))}
        </div>
      )}
      {isMetro && (
        <div class="panel options" role="group" aria-label="Transit">
          <ToolButton active={tool === 'place' && fk === FacilityKind.BusStop} label={`Bus stop · ${usd(FACILITIES[FacilityKind.BusStop]!.cost)}`} onClick={() => actions.setFacility(FacilityKind.BusStop)}>
            <span class="opt-dot" aria-hidden="true" />
          </ToolButton>
          <ToolButton active={tool === 'place' && fk === FacilityKind.MetroStation} label={`Metro station · ${usd(FACILITIES[FacilityKind.MetroStation]!.cost)}`} onClick={() => actions.setFacility(FacilityKind.MetroStation)}>
            <span class="opt-dot" aria-hidden="true" />
          </ToolButton>
          <ToolButton active={tool === 'metro'} label="Metro line · $30 / m" onClick={() => actions.selectTool('metro')}>
            <span class="opt-dot" aria-hidden="true" />
          </ToolButton>
          <ToolButton active={tool === 'place' && fk === FacilityKind.Airport} label={`Airport · ${usd(FACILITIES[FacilityKind.Airport]!.cost)}`} onClick={() => actions.setFacility(FacilityKind.Airport)}>
            <span class="opt-dot" aria-hidden="true" />
          </ToolButton>
        </div>
      )}
      {tool === 'place' && !isMetro && (
        <div class="panel options" role="group" aria-label="Facility">
          {group.map((k) => {
            const spec = FACILITIES[k]!;
            const locked = !ui.sandbox.value && !ui.unlockAll.value && spec.minPopulation !== undefined && ui.population.value < spec.minPopulation;
            const label = `${spec.name} · ${usd(spec.cost)}${locked ? ` · from ${spec.minPopulation!.toLocaleString('en-US')} residents` : ''}`;
            return (
              <ToolButton key={k} active={fk === k} label={label} onClick={() => actions.setFacility(k)}>
                <span class={`opt-dot${locked ? ' is-locked' : ''}`} aria-hidden="true" />
              </ToolButton>
            );
          })}
        </div>
      )}
      <nav class="panel toolbar" aria-label="Build tools">
        <ToolButton active={tool === 'road' && road === 0} label="Street" onClick={() => (tool === 'road' && road === 0 ? actions.selectTool('none') : actions.setRoadType(0))}>
          <IconRoad size={18} />
        </ToolButton>
        <ToolButton active={tool === 'road' && road === 1} label="Avenue" onClick={() => (tool === 'road' && road === 1 ? actions.selectTool('none') : actions.setRoadType(1))}>
          <IconAvenue size={18} />
        </ToolButton>
        <div class="toolbar-sep" />
        {zoneBtn(1, 'Homes', <IconHome size={18} />)}
        {zoneBtn(2, 'Shops', <IconShop size={18} />)}
        {zoneBtn(3, 'Industry', <IconFactory size={18} />)}
        {zoneBtn(0, 'De-zone', <IconErase size={18} />)}
        <div class="toolbar-sep" />
        <ToolButton active={tool === 'place' && isPower} label="Power" onClick={() => (tool === 'place' && isPower ? actions.selectTool('none') : actions.setFacility(POWER_FACILITIES[0]))}>
          <IconBolt size={18} />
        </ToolButton>
        <ToolButton active={tool === 'place' && isWater} label="Water" onClick={() => (tool === 'place' && isWater ? actions.selectTool('none') : actions.setFacility(WATER_FACILITIES[0]))}>
          <IconDrop size={18} />
        </ToolButton>
        <ToolButton active={tool === 'place' && isService} label="Services" onClick={() => (tool === 'place' && isService ? actions.selectTool('none') : actions.setFacility(SERVICE_FACILITIES[0]))}>
          <IconShield size={18} />
        </ToolButton>
        <ToolButton active={tool === 'place' && isCampus} label="Business" onClick={() => (tool === 'place' && isCampus ? actions.selectTool('none') : actions.setFacility(CAMPUS_FACILITIES[0]))}>
          <IconCampus size={18} />
        </ToolButton>
        <ToolButton active={isMetro} label="Transit" onClick={() => (isMetro ? actions.selectTool('none') : actions.setFacility(TRANSIT_FACILITIES[0]))}>
          <IconTrain size={18} />
        </ToolButton>
        <ToolButton active={tool === 'place' && isCivic} label="Civic" onClick={() => (tool === 'place' && isCivic ? actions.selectTool('none') : actions.setFacility(CIVIC_FACILITIES[0]))}>
          <IconCivic size={18} />
        </ToolButton>
        <ToolButton active={tool === 'place' && isLandmark} label="Landmarks" onClick={() => (tool === 'place' && isLandmark ? actions.selectTool('none') : actions.setFacility(LANDMARK_FACILITIES[0]))}>
          <IconLandmark size={18} />
        </ToolButton>
        <div class="toolbar-sep" />
        {ui.undo.value && (
          <ToolButton active={false} label="Undo" hotkey="Ctrl+Z" onClick={() => actions.undo()}>
            <IconUndo />
          </ToolButton>
        )}
        <ToolButton danger active={tool === 'bulldoze'} label="Bulldoze" hotkey="X" onClick={() => actions.selectTool(tool === 'bulldoze' ? 'none' : 'bulldoze')}>
          <IconBulldoze size={18} />
        </ToolButton>
      </nav>
    </div>
  );
}

function DevOverlay(): JSX.Element | null {
  if (!ui.showDev.value) return null;
  return <pre class="panel dev">{ui.devText.value}</pre>;
}

const WELCOME_KEY = 'metropolis.welcome.v1';
/** The privacy policy and terms, shipped with the game (relative on a portal build). */
export const PRIVACY_URL = `${import.meta.env.BASE_URL}privacy.html`;

function seenWelcome(): boolean {
  try {
    return localStorage.getItem(WELCOME_KEY) === '1';
  } catch {
    return false;
  }
}

/** First visit only: what the game is, what the AI does, and where to start. */
function Welcome(): JSX.Element | null {
  const [open, setOpen] = useState(() => !document.body.classList.contains('shots') && !seenWelcome());
  const [ai, setAi] = useState<boolean | null>(null);
  useEffect(() => {
    if (open) void aiStatus().then((s) => setAi(s.ready));
  }, [open]);
  if (!open || ui.loading.value !== null || ui.intro.value) return null;
  const close = (): void => {
    try {
      localStorage.setItem(WELCOME_KEY, '1');
    } catch {
      /* private window: show it again next time */
    }
    setOpen(false);
  };
  return (
    <div class="welcome-backdrop" role="dialog" aria-modal="true" aria-labelledby="welcome-title">
      <div class="panel welcome">
        <div class="welcome-kicker">A city builder with an AI council</div>
        <h1 id="welcome-title">
          {GAME_NAME}
        </h1>
        <ul class="welcome-points">
          <li>
            <strong>Build.</strong> Lay a street, zone homes, shops and industry, and keep power, water and services ahead of the people moving in. The goal card at the top left shows the next step.
          </li>
          <li>
            <strong>Govern.</strong> When something goes wrong, call the <em>Council</em>: ministers argue from your city's real numbers, code checks every figure and rule, and you make the call.
          </li>
          <li>
            <strong>Protect.</strong> Fund your departments: earthquakes, floods, fires, cyclones and drone raids will test the city, with a warning first.
          </li>
          <li>
            <strong>Explore.</strong> Press <kbd>T</kbd> to drive through your city. Stuck? <em>Ask</em> answers from your city's live data, in English or Hindi.
          </li>
        </ul>
        <div class="welcome-keys">
          <kbd>W</kbd>
          <kbd>A</kbd>
          <kbd>S</kbd>
          <kbd>D</kbd> or drag to move · <kbd>Q</kbd>
          <kbd>E</kbd> rotate · scroll to zoom · <kbd>M</kbd> menu and saves
        </div>
        <div class="welcome-foot">
          <span class={`welcome-ai ${ai ? 'on' : 'off'}`}>
            {ai === null ? 'Checking the AI…' : ai ? 'AI connected: ministers speak through a language model.' : 'Offline AI: ministers use built-in rule-based agents, at no cost.'}
            <span class="welcome-legal">
              {' '}
              By playing you agree to the{' '}
              <a href={PRIVACY_URL} target="_blank" rel="noopener">
                privacy policy and terms
              </a>
              .
            </span>
          </span>
          <button type="button" class="welcome-go" onClick={close}>
            Start building
          </button>
        </div>
      </div>
    </div>
  );
}

/** Photo mode: only a slim bar, so the city fills the screen. */
function PhotoBar(): JSX.Element {
  return (
    <div class="panel photo-bar">
      <span class="muted">Photo mode · move the camera to frame your city</span>
      <button type="button" class="btn btn-accent" onClick={() => actions.savePhoto()}>
        Save picture
      </button>
      <button type="button" class="btn" onClick={() => actions.photo(false)}>
        Done
      </button>
    </div>
  );
}

function Hud(): JSX.Element {
  // While the council sits (and on the way in and out) the city's HUD steps aside.
  const city = ui.cinema.value === 'off';
  return (
    <>
      <ChallengeResult />
      {ui.adPlaying.value && (
        <div class="ad-block" role="status">
          <div class="panel">Video playing… the city is paused.</div>
        </div>
      )}
      {city && ui.photo.value && <PhotoBar />}
      {city && !ui.photo.value && (
        <>
          <TopBar />
          <HazardBanner />
          {ui.drive.value ? (
            <DrivePanel />
          ) : (
            <>
              <Alerts />
              <GoalBanner />
          <UnlockBanner />
              <HazardReportCard />
              <BudgetReviewCard />
              <BudgetPanel />
              <Menu />
              <Inspect />
              <MinisterRequestCard />
              <CitizenFeed />
              <AssistantPanel />
              <Toolbar />
              <Help />
              {/* Outside a meeting the inspector shows the last few meetings' traces. */}
              {!ui.council.value && <Inspector />}
            </>
          )}
        </>
      )}
      <CouncilChamber />
      <DevOverlay />
      <Loading />
      <Welcome />
      {city && <ResumeCard />}
      {city && <SignInNudge />}
    </>
  );
}

/**
 * Scales the HUD to the window: full size from about 1360 by 760, down to 78% in the
 * small iframes game portals use. Below 820 px of height the camera help starts folded.
 */
function fitHud(root: HTMLElement): void {
  const apply = (): void => {
    const z = Math.max(0.78, Math.min(1, window.innerWidth / 1360, window.innerHeight / 760));
    root.style.setProperty('--hud-zoom', z.toFixed(3));
  };
  apply();
  window.addEventListener('resize', apply);
  if (window.innerHeight < 820) ui.showHelp.value = false;
}

export function mountHud(root: HTMLElement): void {
  fitHud(root);
  render(<Hud />, root);
}
