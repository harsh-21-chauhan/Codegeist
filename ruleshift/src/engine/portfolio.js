/**
 * RuleShift — synthetic but realistic loan-application history.
 *
 * Real lenders would replay their own decision log (last 6–12 months of
 * applications with known repayment outcomes). For a judge-testable demo we
 * generate a deterministic portfolio from a fixed seed, so every install sees
 * exactly the same 5,000 applications and the same numbers in the demo video.
 *
 * Everything here is plain JavaScript — no AI/LLM involved.
 */

// Loss given default: share of the loan amount that is lost when a borrower defaults.
export const LGD = 0.65;
// Net interest margin earned on a performing (non-defaulted) loan over its life.
export const NET_MARGIN = 0.11;
export const PORTFOLIO_SIZE = 5000;
export const PORTFOLIO_SEED = 20261222;
// Baseline log-odds of default (calibrated so the current policy loses ~1.6% of approved amount).
const INTERCEPT = -2.45;
export const PORTFOLIO_WINDOW = 'Jan–Jun 2026 personal-loan applications (seeded demo log)';

/** Small, fast, deterministic pseudo-random generator (mulberry32). */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Standard normal sample using the Box–Muller transform. */
function gaussian(rand) {
  let u = 0;
  let v = 0;
  while (u === 0) u = rand();
  while (v === 0) v = rand();
  return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
}

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

function pick(rand, weighted) {
  const r = rand();
  let acc = 0;
  for (const [value, weight] of weighted) {
    acc += weight;
    if (r < acc) return value;
  }
  return weighted[weighted.length - 1][0];
}

export function ageBandOf(age) {
  if (age <= 25) return '21-25';
  if (age <= 40) return '26-40';
  return '41-60';
}

/**
 * Generate the application history.
 * Each application has the fields referenced by the credit policy rules
 * (age, cibil, foirPct, dpd90, monthlyIncome, employment) plus fairness
 * segments (gender, region, ageBand) and the realised outcome (defaulted).
 */
export function generatePortfolio(size = PORTFOLIO_SIZE, seed = PORTFOLIO_SEED) {
  const rand = mulberry32(seed);
  const apps = [];

  for (let i = 0; i < size; i += 1) {
    const region = pick(rand, [['Urban', 0.5], ['Semi-Urban', 0.3], ['Rural', 0.2]]);
    const gender = rand() < 0.62 ? 'Male' : 'Female';

        const age = 21 + Math.floor(rand() * 40);

    const salariedProb = region === 'Urban' ? 0.66 : region === 'Semi-Urban' ? 0.64 : 0.62;
    const employment = rand() < salariedProb ? 'Salaried' : 'Self-Employed';

    // Monthly net income (INR), log-normal around a region-specific median.
    const median = region === 'Urban' ? 50000 : region === 'Semi-Urban' ? 47000 : 45000;
    const genderFactor = gender === 'Female' ? 0.92 : 1.0;
    const empFactor = employment === 'Salaried' ? 1.05 : 0.95;
    const ageFactor = age <= 25 ? 0.86 : age > 45 ? 1.05 : 1.0;
    const monthlyIncome =
      Math.round((median * genderFactor * empFactor * ageFactor * Math.exp(0.45 * gaussian(rand))) / 500) * 500;

    // Bureau score: rural applicants have thinner credit files -> slightly lower scores.
    const cibilMean = 718 + (region === 'Rural' ? -4 : region === 'Semi-Urban' ? -2 : 0) + (age <= 25 ? -2 : 0);
    const cibil = Math.round(clamp(cibilMean + 58 * gaussian(rand), 300, 900));

    // FOIR: % of monthly income already committed to EMIs.
    const foirPct = Math.round(clamp(36 + 12 * gaussian(rand), 5, 80));

    // 90+ days-past-due event in the last 12 months.
    const dpd90 = rand() < 0.06 ? 1 : 0;

    const loanAmount = Math.round((monthlyIncome * (4 + rand() * 8)) / 1000) * 1000;

    // "True" probability of default — what actually happened after approval.
    const logit =
      INTERCEPT -
      0.0135 * (cibil - 700) +
      0.055 * (foirPct - 40) +
      1.1 * dpd90 +
      (employment === 'Self-Employed' ? 0.35 : 0) -
      0.35 * Math.log(monthlyIncome / 40000) +
      (age < 25 ? 0.25 : 0);
    const pd = 1 / (1 + Math.exp(-logit));
    const defaulted = rand() < pd;

    apps.push({
      id: `APP-${String(i + 1).padStart(5, '0')}`,
      region,
      gender,
      age,
      ageBand: ageBandOf(age),
      employment,
      monthlyIncome,
      cibil,
      foirPct,
      dpd90,
      loanAmount,
      lti: Math.round((loanAmount / monthlyIncome) * 10) / 10,
      defaulted,
    });
  }
  return apps;
}

let cached = null;
/** Portfolio is generated once per function instance and reused (cheap & deterministic). */
export function getPortfolio() {
  if (!cached) cached = generatePortfolio();
  return cached;
}
