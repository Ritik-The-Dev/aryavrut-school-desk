/**
 * Records the ≤ 5 minute demo walkthrough with Playwright (installed Chrome).
 *
 *   npm run db:seed                 # clean, deterministic starting state
 *   npx tsx scripts/record-demo.ts  # writes artifacts/video-raw/*.webm
 *
 * Convert to MP4 afterwards (see README / package.json "demo:video"):
 *   ffmpeg -y -i artifacts/video-raw/*.webm -c:v libx264 -pix_fmt yuv420p -crf 24 -preset medium -movflags +faststart -an artifacts/demo-recording.mp4
 *
 * The script mutates the dev database (one payment + one reversal + one cover
 * plan + one timetable edit). Run `npm run db:seed` again afterwards for a
 * clean demo state.
 */
import fs from 'node:fs';
import path from 'node:path';
import { config as loadEnv } from 'dotenv';
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from '@playwright/test';

loadEnv({ path: path.resolve(process.cwd(), '.env.local'), override: false, quiet: true });

const BASE = process.env.DEMO_BASE_URL ?? 'http://localhost:3000';
const OUT_DIR = path.resolve('artifacts', 'video-raw');
const VIEWPORT = { width: 1440, height: 810 };

fs.rmSync(OUT_DIR, { recursive: true, force: true });
fs.mkdirSync(OUT_DIR, { recursive: true });

// Kept at module scope so a failure midway can still close Chrome cleanly and
// release the recorded video file.
let activeContext: BrowserContext | null = null;
let activeBrowser: Browser | null = null;

const wait = (page: Page, ms: number) => page.waitForTimeout(ms);

async function caption(page: Page, html: string): Promise<void> {
  // Installed on demand: a context init script runs before <html> exists in this
  // Next.js dev setup and gets replaced when the real document commits.
  await page.evaluate((value) => {
    const host = document.body ?? document.documentElement;
    if (!host) return;

    if (!document.getElementById('demo-style')) {
      const style = document.createElement('style');
      style.id = 'demo-style';
      style.textContent = `
        #demo-caption {
          position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%);
          max-width: min(1080px, calc(100vw - 80px)); z-index: 2147483647;
          background: rgba(18, 30, 24, 0.94); color: #fdfbf5;
          font: 600 21px/1.38 "Segoe UI", "Helvetica Neue", Arial, sans-serif;
          padding: 13px 26px; border-radius: 14px; text-align: center;
          box-shadow: 0 14px 40px rgba(0,0,0,0.35); border: 1px solid rgba(255,255,255,0.12);
          opacity: 0; transition: opacity 0.25s ease; pointer-events: none;
          letter-spacing: 0.005em;
        }
        #demo-caption b { color: #ffd27a; font-weight: 700; }
        #demo-caption .step {
          display: block; font-size: 12px; letter-spacing: 0.16em; text-transform: uppercase;
          color: #9fd3b4; margin-bottom: 4px; font-weight: 700;
        }
        #demo-cursor {
          position: fixed; left: 0; top: 0; width: 30px; height: 30px; margin: -15px 0 0 -15px;
          z-index: 2147483646; pointer-events: none; will-change: transform; opacity: 0;
        }
        #demo-cursor::before {
          content: ""; position: absolute; inset: 0; border-radius: 50%;
          border: 3px solid #ffb648; background: rgba(255, 182, 72, 0.24);
          box-shadow: 0 2px 10px rgba(0,0,0,0.35);
        }
        #demo-cursor::after {
          content: ""; position: absolute; left: 50%; top: 50%; width: 6px; height: 6px;
          margin: -3px 0 0 -3px; border-radius: 50%; background: #1f2a22;
        }
        .demo-ripple {
          position: fixed; width: 46px; height: 46px; margin: -23px 0 0 -23px; border-radius: 50%;
          border: 3px solid #ffb648; z-index: 2147483645; pointer-events: none;
          animation: demo-ripple 0.55s ease-out forwards;
        }
        @keyframes demo-ripple {
          from { transform: scale(0.25); opacity: 0.95; }
          to { transform: scale(1.45); opacity: 0; }
        }
      `;
      (document.head ?? document.documentElement).appendChild(style);
    }

    const w = window as unknown as { __demoPointerBound?: boolean };
    if (!w.__demoPointerBound) {
      w.__demoPointerBound = true;
      window.addEventListener(
        'mousemove',
        (event) => {
          const cursor = document.getElementById('demo-cursor');
          if (!cursor) return;
          cursor.style.opacity = '1';
          cursor.style.transform = `translate(${event.clientX}px, ${event.clientY}px)`;
        },
        true,
      );
      window.addEventListener(
        'mousedown',
        (event) => {
          const ripple = document.createElement('div');
          ripple.className = 'demo-ripple';
          ripple.style.left = `${event.clientX}px`;
          ripple.style.top = `${event.clientY}px`;
          (document.body ?? document.documentElement).appendChild(ripple);
          window.setTimeout(() => ripple.remove(), 650);
        },
        true,
      );
    }

    if (!document.getElementById('demo-cursor')) {
      const cursor = document.createElement('div');
      cursor.id = 'demo-cursor';
      host.appendChild(cursor);
    }
    let bar = document.getElementById('demo-caption');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'demo-caption';
      bar.setAttribute('aria-hidden', 'true');
      host.appendChild(bar);
    }
    bar.innerHTML = value;
    bar.style.opacity = '1';
  }, html);
}

async function hideCaption(page: Page): Promise<void> {
  await page.evaluate(() => {
    const el = document.getElementById('demo-caption');
    if (el) el.style.opacity = '0';
  });
}

async function point(page: Page, locator: Locator): Promise<void> {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  if (!box) return;
  const x = box.x + Math.min(box.width / 2, 160);
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y, { steps: 16 });
  await wait(page, 160);
}

async function tap(page: Page, locator: Locator): Promise<void> {
  await point(page, locator);
  await locator.click();
}

async function typeInto(page: Page, locator: Locator, text: string, delay = 45): Promise<void> {
  await point(page, locator);
  await locator.click();
  await locator.press('Control+A');
  await locator.pressSequentially(text, { delay });
}

async function main() {
  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--force-device-scale-factor=1', '--hide-scrollbars=false'],
  });
  activeBrowser = browser;
  const context = await browser.newContext({
    viewport: VIEWPORT,
    recordVideo: { dir: OUT_DIR, size: VIEWPORT },
    baseURL: BASE,
    acceptDownloads: true,
  });
  activeContext = context;

  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  page.on('dialog', (dialog) => void dialog.accept());

  // -------------------------------------------------------------------------
  // 0. Title
  // -------------------------------------------------------------------------
  await page.goto('/login', { waitUntil: 'networkidle' });
  await caption(
    page,
    '<span class="step">Aryavrut trial assignment · demo</span><b>Aryavrut School Desk</b> — Fee Desk (Assignment 1) + Teacher Cover Planner (Assignment 2, Option A)',
  );
  await wait(page, 6000);

  // -------------------------------------------------------------------------
  // 1. Cashier signs in
  // -------------------------------------------------------------------------
  await caption(page, '<span class="step">Fee desk · cashier</span>One click signs in as <b>Priya Kulkarni</b>, the cashier — synthetic account, demo mode.');
  await wait(page, 1500);
  await tap(page, page.locator('.demo-card', { hasText: 'Cashier' }));
  await page.waitForURL('**/desk');
  await page.waitForSelector('.student-row');
  await wait(page, 1200);

  await caption(page, '<span class="step">Student directory</span>72 students with dues rebuilt from the ledger for today. Let’s find <b>Aarav Mehta</b>.');
  await wait(page, 2200);
  const search = page.getByPlaceholder('Name, admission no. or phone');
  await typeInto(page, search, 'Aarav', 110);
  await wait(page, 1200);
  await tap(page, page.getByRole('link', { name: /Aarav Mehta/ }));
  await page.waitForURL(/\/desk\/[0-9a-f-]{36}$/);
  await page.getByRole('heading', { level: 1, name: 'Aarav Mehta' }).waitFor();
  await wait(page, 900);

  await caption(
    page,
    '<span class="step">Aarav Mehta · Class 4-A</span>Staff child (50%) + second child (10%) + transport. <b>₹12,000 due on 24 Dec 2026</b>: ₹10,000 fees, ₹2,000 late fee.',
  );
  await wait(page, 4800);

  const quarterHeading = page.getByRole('heading', { name: 'Quarter by quarter' });
  await point(page, quarterHeading);
  await page.mouse.wheel(0, 250);
  await wait(page, 700);
  await caption(
    page,
    'Q2 and Q3 each hit the <b>₹1,000 late-fee cap</b>. Q4 is invoiced from 1 Jan and due 10 Jan — shown, not yet counted.',
  );
  await wait(page, 5200);

  // -------------------------------------------------------------------------
  // 2. Part payment
  // -------------------------------------------------------------------------
  const amount = page.locator('#payment-amount');
  await amount.scrollIntoViewIfNeeded();
  await wait(page, 500);
  await caption(page, '<span class="step">Part payment</span>Take <b>₹3,000 by UPI</b>. The waterfall is applied automatically — oldest quarter first, fees before late fee.');
  await typeInto(page, amount, '3000', 120);
  await wait(page, 3200);

  await tap(page, page.locator('label.method-option', { hasText: 'UPI' }));
  await wait(page, 500);
  const reference = page.locator('input[name="reference"]');
  await typeInto(page, reference, 'UPI 4839201', 65);
  await wait(page, 600);
  await caption(
    page,
    'Split preview: <b>Q2 transport ₹2,500</b> then <b>Q3 tuition ₹500</b>. Every attempt carries an idempotency key, so a double-click or retry saves only one receipt.',
  );
  await wait(page, 4200);

  await tap(page, page.getByRole('button', { name: /Record payment/ }));
  await page.waitForURL(/\/receipts\/[0-9a-f-]{36}/);
  await wait(page, 900);
  const receiptUrl = page.url().split('?')[0];
  const receiptNumber =
    (await page.locator('.receipt-number-block strong').first().innerText()).match(/R-\d{6}/)?.[0] ??
    'R-000140';
  await caption(
    page,
    `<span class="step">Receipt ${receiptNumber}</span>Posted, printable and <b>immutable</b> — there is no edit or delete. A receipt is final the moment it is saved.`,
  );
  await wait(page, 4600);

  // -------------------------------------------------------------------------
  // 3. Cashier requests a reversal (bounced cheque)
  // -------------------------------------------------------------------------
  const reversalHeading = page.getByRole('heading', { name: 'Ask the principal to reverse it' });
  await point(page, reversalHeading);
  await page.mouse.wheel(0, 500);
  await wait(page, 700);
  await caption(
    page,
    '<span class="step">Maker · cashier</span>The cheque bounced. The cashier <b>requests</b> a reversal with a reason — nothing changes until the principal approves.',
  );
  await wait(page, 3000);
  const reason = page.locator('textarea[name="reason"]');
  await typeInto(page, reason, 'Cheque returned unpaid — bank memo dated 24 Dec.', 32);
  await wait(page, 700);
  await tap(page, page.getByRole('button', { name: /Send reversal request/ }));
  await page.getByText('Reversal request pending with the principal').waitFor();
  await wait(page, 700);
  await caption(page, '<b>Pending with the principal.</b> The receipt still counts for now; the request is queued for Dr. Menon.');
  await wait(page, 3600);

  // -------------------------------------------------------------------------
  // 4. Principal signs in
  // -------------------------------------------------------------------------
  await tap(page, page.locator('button[aria-label="Sign out"]'));
  await page.waitForURL('**/login');
  await wait(page, 900);
  await caption(page, '<span class="step">Switch role</span>Now sign in as the principal, <b>Dr. Suresh Menon</b>. The cashier cannot approve anything — enforced on the server.');
  await wait(page, 2600);
  await tap(page, page.locator('.demo-card', { hasText: 'Principal' }));
  await page.waitForURL('**/dues');
  await page.waitForSelector('h1');
  await wait(page, 1000);

  await caption(page, '<span class="step">Principal’s office</span>Dues by class, reversal approvals, the cover planner and the weekly timetable all live here.');
  await wait(page, 3000);

  // -------------------------------------------------------------------------
  // 5. Principal approves the reversal
  // -------------------------------------------------------------------------
  await tap(page, page.getByRole('link', { name: /Reversals/ }));
  await page.waitForURL('**/reversals');
  await page.locator('.reversal-card').first().waitFor();
  await wait(page, 800);
  await caption(
    page,
    '<span class="step">Reversals · maker–checker</span>Priya asked to cancel the cheque receipt. The card shows who asked, when and why — and the exact effect of approving.',
  );
  await wait(page, 4600);

  await tap(page, page.getByRole('button', { name: 'Approve reversal' }).first());
  await page.locator('.decision-panel').waitFor();
  await wait(page, 700);
  await caption(page, 'Approving voids the receipt for every date, re-opens late fees, and adds a <b>₹500 bounced-cheque charge</b> from today.');
  await wait(page, 2600);
  const note = page.locator('.decision-panel textarea');
  await typeInto(page, note, 'Bank return memo verified by the accounts office.', 30);
  await wait(page, 600);
  await tap(page, page.locator('.decision-panel').getByRole('button', { name: /Yes, approve and reverse/ }));
  await page.locator('.banner--success').first().waitFor();
  await wait(page, 800);
  await caption(page, '<b>Approved.</b> The receipt is void, the ₹500 charge is posted, and the decision is recorded against Dr. Menon’s name.');
  await wait(page, 4200);

  await page.getByRole('heading', { name: 'Decision history' }).scrollIntoViewIfNeeded();
  await page.mouse.wheel(0, 420);
  await wait(page, 700);
  await caption(page, '<span class="step">Audit trail</span>Every decision keeps who, when and why. Nothing was edited or deleted.');
  await wait(page, 3600);

  // -------------------------------------------------------------------------
  // 6. The cancelled receipt
  // -------------------------------------------------------------------------
  await page.goto(receiptUrl, { waitUntil: 'networkidle' });
  await wait(page, 900);
  await caption(page, 'The original receipt stays on file — watermarked <b>CANCELLED</b> with the reversal memo.');
  await wait(page, 4200);

  // -------------------------------------------------------------------------
  // 7. Dues by class + CSV export
  // -------------------------------------------------------------------------
  await tap(page, page.locator('a.nav-item[href="/dues"]'));
  await page.waitForURL('**/dues');
  await page.waitForSelector('h1');
  await wait(page, 800);
  await caption(page, '<span class="step">Dues by class</span>Pick any date — dues are <b>recomputed from charges and posted receipts</b>, never read from a stored balance.');
  await wait(page, 2800);
  await tap(page, page.getByRole('link', { name: 'Class 4', exact: true }));
  await page.waitForURL(/class=4/);
  await wait(page, 1400);
  await caption(page, 'Filter to <b>Class 4</b>…');
  await wait(page, 1600);
  const exportLink = page.getByRole('link', { name: 'Export CSV' });
  const downloadPromise = page.waitForEvent('download');
  await tap(page, exportLink);
  const download = await downloadPromise;
  const suggested = download.suggestedFilename();
  await wait(page, 900);
  await caption(page, `…and export the filtered rows as CSV (<b>${suggested}</b>) for the accountant, with a totals row.`);
  await wait(page, 3600);

  // -------------------------------------------------------------------------
  // 8. Cover planner
  // -------------------------------------------------------------------------
  await tap(page, page.locator('a.nav-item[href="/cover"]'));
  await page.waitForURL('**/cover');
  await page.getByRole('heading', { level: 1, name: 'Teacher cover planner' }).waitFor();
  await wait(page, 800);
  await caption(page, '<span class="step">Cover planner · Assignment 2A</span>Pick a school day — let’s use Wednesday 6 January 2027.');
  const dateInput = page.locator('#cover-date');
  await point(page, dateInput);
  await dateInput.fill('2027-01-06');
  await tap(page, page.getByRole('button', { name: 'Open', exact: true }));
  await wait(page, 1200);

  const pickerToggle = page.getByRole('button', { name: /Mark absent teachers|Hide absence list/ });
  if ((await pickerToggle.textContent())?.includes('Mark absent')) {
    await tap(page, pickerToggle);
    await wait(page, 700);
  }
  await caption(page, '<span class="step">Mark absences</span><b>Anita Deshpande</b> (English) is away. The planner looks up every period she teaches that day.');
  const teacherSearch = page.getByPlaceholder('Search teacher, code or subject');
  await typeInto(page, teacherSearch, 'Anita', 90);
  await wait(page, 600);
  await tap(page, page.getByRole('button', { name: /Anita Deshpande/ }));
  await wait(page, 1200);
  await tap(page, page.getByRole('button', { name: /Suggest cover for every period|Rebuild cover plan/ }));
  await page.getByRole('heading', { name: 'Cover suggestions' }).waitFor();
  await wait(page, 900);

  await caption(
    page,
    '<span class="step">Suggestions with reasons</span>Only teachers who are <b>free that period</b> and under <b>2 covers a day</b>. Ranked: same subject → teaches that class → fewest covers in the last 30 days.',
  );
  await wait(page, 5600);
  await page.getByRole('heading', { name: 'Cover suggestions' }).scrollIntoViewIfNeeded();
  await page.mouse.wheel(0, 240);
  await wait(page, 700);
  await caption(page, 'Every suggestion says why it was chosen — and a period with nobody free is left explicitly <b>unfilled</b>.');
  await wait(page, 3800);

  // Override the first suggestion that has an eligible alternative.
  const cards = page.locator('.cover-card');
  const cardCount = await cards.count();
  let overrideDone = false;
  for (let i = 0; i < cardCount && !overrideDone; i += 1) {
    const select = cards.nth(i).locator('select');
    if ((await select.count()) === 0) continue;
    const current = await select.inputValue();
    const options = await select
      .locator('option')
      .evaluateAll((els) =>
        els.map((el) => ({
          value: (el as HTMLOptionElement).value,
          label: el.textContent ?? '',
          disabled: (el as HTMLOptionElement).disabled,
        })),
      );
    const alternative = options.find(
      (o) => o.value && !o.disabled && o.value !== '__unfilled__' && o.value !== current,
    );
    if (alternative) {
      await select.scrollIntoViewIfNeeded();
      await wait(page, 400);
      await point(page, select);
      await select.selectOption(alternative.value);
      overrideDone = true;
    }
  }
  await page.locator('.banner--success').first().waitFor({ timeout: 10_000 });
  await wait(page, 800);
  await caption(page, '<span class="step">Admin override</span>Prefer someone else? Override to any eligible teacher — the server still enforces free, not absent, same period, and max 2 covers a day.');
  await wait(page, 4400);

  // -------------------------------------------------------------------------
  // 9. Weekly timetable editor
  // -------------------------------------------------------------------------
  await tap(page, page.locator('a.nav-item[href="/cover/timetable"]'));
  await page.waitForURL('**/cover/timetable');
  await page.locator('.timetable-table tbody tr').first().waitFor();
  await wait(page, 900);
  await caption(page, '<span class="step">Weekly timetable</span>Monday’s grid: 10 classes × 7 periods. Let’s put one teacher in two classes in the same period…');
  await wait(page, 3000);

  const firstRow = page.locator('.timetable-table tbody tr').first();
  const rowSelects = firstRow.locator('select.cell-select');
  const rowCount = await rowSelects.count();
  const rowValues: string[] = [];
  for (let i = 0; i < rowCount; i += 1) rowValues.push(await rowSelects.nth(i).inputValue());
  const teacherIndex = rowValues.findIndex((v) => v !== '');
  const otherIndex = rowValues.findIndex((v, i) => i !== teacherIndex && v !== rowValues[teacherIndex]);
  if (teacherIndex >= 0 && otherIndex >= 0) {
    await point(page, rowSelects.nth(otherIndex));
    await rowSelects.nth(otherIndex).selectOption(rowValues[teacherIndex]);
    await page.locator('.banner--warning').first().waitFor();
    await wait(page, 700);
    await caption(page, '<b>Double-booked.</b> The clashing cells turn red and saving is blocked — and the server rejects double-booking too.');
    await wait(page, 4600);

    // Resolve the clash with a teacher who is free in this period, then save.
    const used = new Set(rowValues.filter(Boolean));
    used.delete(rowValues[teacherIndex]);
    const freeTeacher = await rowSelects
      .nth(otherIndex)
      .locator('option')
      .evaluateAll(
        (els, usedValues) =>
          els
            .map((el) => ({ value: (el as HTMLOptionElement).value, label: el.textContent ?? '' }))
            .find((o) => o.value && !usedValues.includes(o.value)) ?? null,
        [...used],
      );
    if (freeTeacher) {
      await point(page, rowSelects.nth(otherIndex));
      await rowSelects.nth(otherIndex).selectOption(freeTeacher.value);
      await wait(page, 900);
      await caption(page, 'Swap in a teacher who is free in that period — the warning clears and <b>Save weekday timetable</b> is enabled.');
      await wait(page, 2800);
      await tap(page, page.getByRole('button', { name: /Save weekday timetable/ }));
      await page.locator('.banner--success').first().waitFor();
      await wait(page, 800);
      await caption(page, '<b>Saved.</b> The cover planner uses the updated timetable straight away. Every save replaces the whole day in one transaction.');
      await wait(page, 4000);
    }
  }

  // -------------------------------------------------------------------------
  // 10. Close
  // -------------------------------------------------------------------------
  await caption(
    page,
    '<span class="step">Aryavrut School Desk</span>Append-only fee ledger + explainable cover planner · Next.js, PostgreSQL, TypeScript · synthetic data · 44 automated tests',
  );
  await wait(page, 5500);
  await hideCaption(page);
  await wait(page, 500);

  const video = page.video();
  await context.close();
  activeContext = null;
  await browser.close();
  activeBrowser = null;
  if (video) {
    const src = await video.path();
    console.log(`[demo] recorded ${src}`);
  }
  console.log(`[demo] raw video folder: ${OUT_DIR}`);
}

main().catch(async (error) => {
  console.error('[demo] failed:', error);
  await activeContext?.close().catch(() => {});
  await activeBrowser?.close().catch(() => {});
  activeContext = null;
  activeBrowser = null;
  process.exitCode = 1;
});
