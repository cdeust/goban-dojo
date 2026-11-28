import { expect, test, type Locator, type Page } from '@playwright/test';

/** Avertissements connus, émis par les bibliothèques et sans effet sur l'application. */
const TOLERATED = [
  /THREE\.Clock: This module has been deprecated/,
  // Émis par le pilote quand le test relit lui-même les pixels du canvas.
  /GPU stall due to ReadPixels/,
];

interface Watch {
  problems: string[];
  foreign: string[];
}

/** Surveille la console, les violations de CSP et toute requête sortant de l'origine. */
function watch(page: Page): Watch {
  const w: Watch = { problems: [], foreign: [] };
  page.on('console', (m) => {
    if (m.type() !== 'error' && m.type() !== 'warning') return;
    if (TOLERATED.some((re) => re.test(m.text()))) return;
    w.problems.push(`[${m.type()}] ${m.text()}`);
  });
  page.on('pageerror', (e) => w.problems.push(`[pageerror] ${e.message}`));
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (!['data:', 'blob:'].includes(url.protocol) && url.origin !== 'http://127.0.0.1:4173') {
      w.foreign.push(r.url());
    }
  });
  return w;
}

async function enter(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: 'Entrer au dojo' }).click();
  await page
    .getByRole('complementary', { name: 'Carnet' })
    .getByRole('button', { name: 'Récit', exact: true })
    .click();
  await expect(page.getByRole('heading', { name: 'L’enfant d’Innoshima' })).toBeVisible();
}

async function expectDockedGoban(page: Page, simulation: Locator): Promise<void> {
  const board = await page.locator('canvas[data-rendered="true"]').boundingBox();
  const panel = await simulation.boundingBox();
  const viewport = page.viewportSize();
  if (!board || !panel || !viewport) throw new Error('Goban ou encart hors affichage');
  expect(panel.y).toBeGreaterThanOrEqual(board.y + board.height);
  expect(panel.x).toBeLessThan(board.x + board.width);
  expect(panel.x + panel.width).toBeGreaterThan(board.x);
  expect(panel.x).toBeGreaterThanOrEqual(0);
  expect(panel.y).toBeGreaterThanOrEqual(0);
  expect(panel.x + panel.width).toBeLessThanOrEqual(viewport.width);
  expect(panel.y + panel.height).toBeLessThanOrEqual(viewport.height);
}

async function openRedEarGame(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Parties', exact: true }).first().click();
  await page.getByRole('searchbox').fill('1846-09-11');
  const game = page.locator('.row').filter({ has: page.locator('time[datetime="1846-09-11"]') });
  await game.click();
  await expect(game).toHaveAttribute('aria-current', 'true');
  await page.getByRole('button', { name: 'Premier coup', exact: true }).click();
  await expect(page.getByRole('slider', { name: 'Coup', exact: true })).toHaveValue('0');
}

test('ouverture : le carnet du dojo prime sur le récit et propose un entraînement contre Leela Zero', async ({
  page,
}) => {
  const w = watch(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Goban Dojo' })).toBeVisible();
  await expect(page.locator('.intro__count')).toContainText('469 parties');
  await page.getByRole('button', { name: 'Entrer au dojo' }).click();
  const carnet = page.getByRole('complementary', { name: 'Carnet' });
  await expect(carnet.getByRole('heading', { name: 'Carnet du dojo' })).toBeVisible();
  await expect(carnet.getByRole('button', { name: 'Commencer la leçon' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'L’enfant d’Innoshima' })).toHaveCount(0);
  await carnet.getByRole('button', { name: 'Démarrer un entraînement IA' }).click();
  const atelier = page.getByRole('region', { name: 'Explorer une autre suite' });
  await expect(atelier.getByLabel('Adversaire')).toHaveValue('engine');
  await expect(page.locator('canvas')).toBeVisible();
  // WebGL a bien dessiné la scène : le moteur marque le canvas après sa première image non vide.
  // (Une capture d'écran du canvas est trop lente en rendu logiciel sur les machines de CI.)
  await expect(page.locator('canvas[data-rendered="true"]')).toBeVisible({ timeout: 45_000 });
  expect(w.problems).toEqual([]);
  expect(w.foreign).toEqual([]);
});

test('la politique de sécurité du contenu est en place et rien ne la viole', async ({ page }) => {
  const w = watch(page);
  await page.addInitScript(() => {
    (window as unknown as { __csp: string[] }).__csp = [];
    document.addEventListener('securitypolicyviolation', (e) =>
      (window as unknown as { __csp: string[] }).__csp.push(
        `${e.violatedDirective} ${e.blockedURI}`,
      ),
    );
  });
  await enter(page);
  const csp = await page
    .locator('meta[http-equiv="Content-Security-Policy"]')
    .getAttribute('content');
  expect(csp).toContain("default-src 'none'");
  expect(csp).toContain("script-src 'self'");
  expect(csp).not.toContain("'unsafe-eval'");
  await page.keyboard.press('ArrowRight');
  await page.getByRole('button', { name: 'Aide & sources' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  // Une tentative d'injection est bel et bien bloquée par la politique.
  const blocked = await page.evaluate(
    () =>
      new Promise<boolean>((resolve) => {
        document.addEventListener('securitypolicyviolation', () => resolve(true), { once: true });
        const s = document.createElement('script');
        s.textContent = 'window.__pwned = true';
        document.head.append(s);
        setTimeout(() => resolve(false), 1000);
      }),
  );
  expect(blocked).toBe(true);
  expect(await page.evaluate(() => '__pwned' in window)).toBe(false);
  const violations = await page.evaluate(() => (window as unknown as { __csp: string[] }).__csp);
  expect(violations.filter((v) => !v.startsWith('script-src-elem inline'))).toEqual([]);
  expect(w.foreign).toEqual([]);
});

test('relecture au clavier : chaque coup est annoncé en toutes lettres', async ({ page }) => {
  const w = watch(page);
  await enter(page);
  const live = page.getByTestId('live');
  await expect(live).toContainText(
    'Yasuda Eisai contre Itagaki Chuzo, 14 décembre 1839. Position initiale',
  );
  await page.locator('canvas').click({ position: { x: 300, y: 300 } });
  await page.keyboard.press('ArrowRight');
  await expect(live).toContainText('Coup 1 sur 191 : Noir R16');
  await page.keyboard.press('Shift+ArrowRight');
  await expect(live).toContainText('Coup 11 sur 191');
  await page.keyboard.press('ArrowLeft');
  await expect(live).toContainText('Coup 10 sur 191');
  await page.keyboard.press('End');
  await expect(live).toContainText('Coup 191 sur 191');
  await page.keyboard.press('Home');
  await expect(live).toContainText('Position initiale');
  expect(w.problems).toEqual([]);
});

test('la partie de l’oreille rouge : recherche, coup 127, légende', async ({ page }) => {
  const w = watch(page);
  await enter(page);
  await openRedEarGame(page);
  await expect(page.getByRole('region', { name: 'Partie en cours' })).toContainText(
    '11 septembre 1846',
  );
  await expect(page.getByRole('region', { name: 'Partie en cours' })).toContainText(
    'Inoue Gennan Inseki',
  );
  await page.getByRole('slider', { name: 'Coup' }).fill('127');
  await expect(page.getByRole('heading', { name: 'Le coup de l’oreille rouge' })).toBeVisible();
  await expect(page.getByTestId('live')).toContainText('Coup 127 sur 325 : Noir K11');
  // Le récit a suivi : chapitre III.
  await page.getByRole('button', { name: 'Récit', exact: true }).first().click();
  await expect(page.getByRole('heading', { name: 'La partie de l’oreille rouge' })).toBeVisible();
  expect(w.problems).toEqual([]);
});

test('lecture automatique : les coups avancent, la pause les arrête', async ({ page }) => {
  test.slow();
  await enter(page);
  await page.getByRole('button', { name: 'Vitesse 8 coups par seconde' }).click();
  await page.getByRole('button', { name: 'Lecture' }).click();
  const slider = page.getByRole('slider', { name: 'Coup' });
  // Un seul coup suffit à prouver que l'horloge tourne : en rendu logiciel, chaque image bloque
  // le fil principal, et la cadence réelle se mesure avec scripts/dev/playcheck.ts.
  await expect
    .poll(async () => Number(await slider.inputValue()), { timeout: 90_000 })
    .toBeGreaterThanOrEqual(1);
  await page.getByRole('button', { name: 'Pause' }).click();
  const stopped = Number(await slider.inputValue());
  await page.waitForTimeout(800);
  expect(Number(await slider.inputValue())).toBe(stopped);
});

test('vues, numéros et boîte d’aide', async ({ page }) => {
  const w = watch(page);
  await enter(page);
  const top = page.getByRole('button', { name: 'Dessus' });
  await top.click();
  await expect(top).toHaveAttribute('aria-pressed', 'true');
  // Les effets de mise en scène sont actifs par défaut et se coupent d'un clic.
  const effects = page.getByRole('button', { name: 'Halos' });
  await expect(effects).toHaveAttribute('aria-pressed', 'true');
  await effects.click();
  await expect(effects).toHaveAttribute('aria-pressed', 'false');
  const numbers = page.getByRole('button', { name: 'Numéros' });
  await expect(numbers).toHaveAttribute('aria-pressed', 'true');
  await numbers.click();
  await expect(numbers).toHaveAttribute('aria-pressed', 'false');
  await page.getByRole('button', { name: 'Aide & sources' }).click();
  const dialog = page.getByRole('dialog', { name: 'Aide & sources' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('link')).toHaveCount(7);
  for (const link of await dialog.getByRole('link').all()) {
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  }
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  expect(w.problems).toEqual([]);
});

test('animations réduites : la relecture reste complète, sans mouvement', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const w = watch(page);
  await enter(page);
  await openRedEarGame(page);
  await page.getByRole('slider', { name: 'Coup' }).fill('325');
  await expect(page.getByTestId('live')).toContainText('Coup 325 sur 325');
  expect(w.problems).toEqual([]);
});

test('téléphone : le goban reste visible, volet ouvert comme fermé', async ({ page }) => {
  // Surface utile d'un téléphone dans son navigateur.
  await page.setViewportSize({ width: 390, height: 700 });
  await enter(page);
  /** Ce qui occupe l'écran : hauteur du goban, recouvrements, commandes hors de l'écran. */
  const layout = () =>
    page.evaluate(() => {
      const box = (selector: string) => document.querySelector(selector)?.getBoundingClientRect();
      const canvas = box('.stage__canvas');
      const card = box('.card');
      const dock = box('.dock');
      const panel = box('.panel');
      const play = document.querySelector('.icon-button--primary');
      const at = play?.getBoundingClientRect();
      const hit = at ? document.elementFromPoint(at.x + at.width / 2, at.y + at.height / 2) : null;
      return {
        goban: (canvas?.height ?? 0) / window.innerHeight,
        // Rien ne passe sur le goban : la fiche et les commandes commencent où il finit.
        cardBelow: !!canvas && !!card && card.top >= canvas.bottom - 1,
        dockBelow: !!canvas && !!dock && dock.top >= canvas.bottom - 1,
        panelBelow: !panel || (!!dock && panel.top >= dock.bottom - 1),
        playReachable: !!play && !!hit && play.contains(hit),
        offscreen: [
          ...document.querySelectorAll(
            '.ribbon, .transport__scrub, .transport__row > .transport__group, .card',
          ),
        ]
          .filter((e) => {
            const r = e.getBoundingClientRect();
            return r.width > 0 && (r.right > window.innerWidth + 1 || r.left < -1);
          })
          .map((e) => e.className),
        overflow: document.documentElement.scrollWidth > window.innerWidth,
      };
    });

  // Volet du récit ouvert : il est sous la scène, pas dessus.
  await expect(page.getByRole('button', { name: 'Fermer le volet' })).toBeVisible();
  // L'écran d'ouverture s'efface et la fiche glisse en place : on attend la fin de ces transitions.
  await expect
    .poll(
      async () => {
        const l = await layout();
        return l.playReachable && l.cardBelow;
      },
      { timeout: 20_000 },
    )
    .toBe(true);
  const open = await layout();
  expect(open.goban).toBeGreaterThan(0.25);
  expect(open).toMatchObject({
    cardBelow: true,
    dockBelow: true,
    panelBelow: true,
    playReachable: true,
    offscreen: [],
    overflow: false,
  });

  // Volet fermé : le goban prend plus de la moitié de l'écran.
  await page.getByRole('button', { name: 'Fermer le volet' }).click();
  await expect(page.getByRole('slider', { name: 'Coup' })).toBeInViewport();
  const closed = await layout();
  expect(closed.goban).toBeGreaterThan(0.5);
  expect(closed).toMatchObject({
    cardBelow: true,
    dockBelow: true,
    playReachable: true,
    offscreen: [],
    overflow: false,
  });
  // Les réglages restent atteignables dans leur bande.
  await page.getByRole('button', { name: 'Dessus' }).scrollIntoViewIfNeeded();
  await expect(page.getByRole('button', { name: 'Dessus' })).toBeInViewport();
});

test('mode « deviner » : indice, coup montré, bilan', async ({ page }) => {
  const w = watch(page);
  await enter(page);
  await page.getByRole('button', { name: 'Fermer le volet' }).click();
  await page.getByRole('button', { name: 'Deviner' }).click();
  const panel = page.getByRole('region', { name: 'Jouer comme Shūsaku' });
  // Première partie connue : l'enfant a les noirs et commence.
  await expect(panel).toContainText('joue-t-il le coup 1', { timeout: 15_000 });
  await panel.getByRole('button', { name: 'Un indice' }).click();
  await panel.getByRole('button', { name: 'Montrer le coup' }).click();
  await expect(panel).toContainText('Shūsaku a joué');
  await expect(panel).toContainText('0 / 1');
  // L'adversaire répond de lui-même, puis c'est de nouveau à Shūsaku.
  await expect(panel).toContainText('joue-t-il le coup 3', { timeout: 15_000 });
  expect(w.problems).toEqual([]);
});

test('exercice : Leela répond au coup humain sur le goban et le bilan mesure cet échange', async ({
  page,
}) => {
  test.slow();
  // Sans animation, la caméra est en place immédiatement : le centre du canvas vise le goban.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const w = watch(page);
  await enter(page);
  await page.getByRole('button', { name: 'Fermer le volet' }).click();
  await page.getByRole('button', { name: 'Explorer' }).click();
  const panel = page.getByRole('region', { name: 'Explorer une autre suite' });
  await expect(panel).toContainText('Position après le coup 0');
  await expect(page.locator('canvas[data-rendered="true"]')).toBeVisible({ timeout: 45_000 });
  const box = await page.locator('canvas').boundingBox();
  if (!box) throw new Error('canvas introuvable');
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const sequence = panel.locator('.mode__moves li');
  await expect(sequence).toHaveCount(2, { timeout: 90_000 });
  await expect(sequence.nth(0)).toContainText('Vous');
  await expect(sequence.nth(1)).toContainText('Leela Zero');
  const balance = panel.locator('.exercise-score');
  await expect(balance.getByRole('heading')).toHaveText('Bilan en points pour Noir');
  await expect(balance.locator('dd').nth(1)).toHaveText(/^[+−-]?\d+(?:,\d)? pt$/, {
    timeout: 90_000,
  });
  await expect(panel).toContainText('À vous de jouer avec Noir.');
  await expect(page.locator('input[aria-label="Coup"]')).toHaveValue('0');
  await panel.getByRole('button', { name: 'Annuler le tour' }).click();
  await expect(sequence).toHaveCount(0);
  await expect(balance).toHaveCount(0);
  expect(w.problems).toEqual([]);
});

test('évaluation des coups : le réseau se charge, juge le coup de la partie et un coup exploré', async ({
  page,
}) => {
  test.slow();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const w = watch(page);
  await page.addInitScript(() => {
    (window as unknown as { __csp: string[] }).__csp = [];
    document.addEventListener('securitypolicyviolation', (e) =>
      (window as unknown as { __csp: string[] }).__csp.push(
        `${e.violatedDirective} ${e.blockedURI}`,
      ),
    );
  });
  await enter(page);
  await page.getByRole('button', { name: 'Fermer le volet' }).click();
  await page.getByRole('button', { name: 'Explorer' }).click();
  const panel = page.getByRole('region', { name: 'Explorer une autre suite' });
  await panel.getByLabel('Adversaire').selectOption('free');
  await panel.getByRole('button', { name: 'Évaluer les coups' }).click();
  // Le premier coup de l'enfant de dix ans, R16, est un coin : le réseau ne le distingue pas du meilleur.
  await expect(panel.locator('.mode__actual').filter({ hasText: 'Dans la partie' })).toContainText(
    'noir a joué R16',
    {
      timeout: 90_000,
    },
  );
  await expect(panel.locator('.mode__actual .verdict')).toHaveText(/bon coup/, { timeout: 90_000 });
  // Un coup au centre du goban vide, lui, perd nettement.
  await expect(page.locator('canvas[data-rendered="true"]')).toBeVisible({ timeout: 45_000 });
  const box = await page.locator('canvas').boundingBox();
  if (!box) throw new Error('canvas introuvable');
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(panel).toContainText('1 coup hors de la partie', { timeout: 15_000 });
  const verdict = panel.locator('.mode__moves .verdict');
  await expect(verdict).toHaveText(/bon coup|discutable|erreur probable/, { timeout: 90_000 });
  await expect(panel).toContainText(/mène d’environ|position équilibrée/);
  expect(await page.evaluate(() => (window as unknown as { __csp: string[] }).__csp)).toEqual([]);
  expect(w.foreign).toEqual([]);
  expect(w.problems).toEqual([]);
});

test('étudier la position du kifu, comparer les suites et retrouver une capture sur mobile', async ({
  page,
}) => {
  test.slow();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await enter(page);
  await page.getByRole('button', { name: 'Étudier cette partie' }).click();
  const study = page.getByRole('region', { name: 'Étude du kifu' });
  await expect(study.getByRole('heading', { name: 'Étude du kifu' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(study.getByRole('button', { name: 'Comparer les suites' })).toBeFocused();
  const slider = page.getByRole('slider', { name: 'Coup', exact: true });
  await expect(slider).toHaveValue('0');
  await expect(study.locator('.study__anchor')).toContainText('Position initiale');
  const tactics = study.getByText('Repères tactiques du kifu', { exact: true });
  await tactics.click();
  await page.keyboard.press('Tab');
  await expect(study.getByLabel('Thème')).toBeFocused();
  await study.getByLabel('Thème').selectOption('captures');
  await expect(study.getByRole('heading', { name: 'Coup 84' })).toBeVisible();
  await expect(slider).toHaveValue('83');
  await expect(study.getByText('Capture.', { exact: true })).toHaveCount(0);
  const studyBox = await study.boundingBox();
  const canvasBox = await page.locator('canvas').boundingBox();
  expect(studyBox).not.toBeNull();
  expect(canvasBox).not.toBeNull();
  expect(studyBox!.y).toBeGreaterThanOrEqual(canvasBox!.y + canvasBox!.height);
  expect(studyBox!.width).toBeLessThanOrEqual(390);
  expect(await study.evaluate((panel) => panel.scrollHeight - panel.clientHeight)).toBe(0);

  await study.getByRole('button', { name: 'Jouer le coup du kifu' }).click();
  await expect(slider).toHaveValue('84');
  await expect(study).toContainText('Retire la pierre en P13');
  await study.getByRole('button', { name: 'Revoir avant le coup' }).click();
  await expect(slider).toHaveValue('83');
  await study.getByRole('button', { name: 'Suivante' }).click();
  await expect(slider).toHaveValue('86');
  await study.getByRole('button', { name: 'Essayer une variante' }).click();
  await expect(page.getByRole('heading', { name: 'Explorer une autre suite' })).toBeFocused();
  await expect(slider).toHaveValue('86');

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole('button', { name: 'Revenir à l’étude' }).click();
  await page
    .getByRole('navigation', { name: 'Volets' })
    .getByRole('button', { name: 'Parties' })
    .click();
  await page.getByLabel('Importer un fichier SGF').setInputFiles({
    name: 'quatre-coins.sgf',
    mimeType: 'application/x-go-sgf',
    buffer: Buffer.from('(;FF[4]GM[1]SZ[19]PB[Prof]PW[Élève]KM[6.5];B[pd];W[dp];B[qp];W[dd])'),
  });
  await slider.fill('1');
  await page.getByRole('button', { name: 'Étudier', exact: true }).click();
  await expect(study.locator('.study__anchor')).toContainText('Blanc au trait · Après le coup 1');
  await tactics.click();
  await expect(study).toContainText('Aucune position pour ce thème');
  await tactics.click();

  await study.getByRole('button', { name: 'Comparer les suites' }).click();
  const ranking = study.getByRole('table', { name: 'Premiers coups évalués' });
  await expect(ranking.getByRole('columnheader', { name: 'Score pour Blanc' })).toBeVisible({
    timeout: 60_000,
  });
  await expect(ranking.getByRole('columnheader', { name: 'Écart au kifu' })).toBeVisible();
  await expect(study.locator('.study__benchmark')).toContainText('Blanc D4');
  await expect(study.locator('.study__score-note')).toContainText('komi de 6,5 pt');
  await expect(study.locator('.study__lines tbody tr')).toHaveCount(10, { timeout: 60_000 });
  const baseline = study.locator('.study__lines tbody tr').filter({ hasText: 'Kifu' });
  await expect(baseline.locator('td').last()).toHaveText('0 pt');
  const alternatives = ranking
    .getByRole('row')
    .filter({ has: page.getByRole('button'), hasNotText: 'Kifu' });
  await expect(alternatives.first().getByRole('cell').nth(1)).toHaveText(/[\d,]+ pt/, {
    timeout: 60_000,
  });
  const choice = await alternatives.first().getByRole('button').getAttribute('aria-label');
  if (!choice) throw new Error('Une variante doit nommer son premier coup');
  const point = choice.replace('Lire la suite ', '');
  // La ligne choisie garde son identité quand les résultats suivants changent le classement.
  await study.getByRole('button', { name: choice, exact: true }).click();
  const reader = study.getByRole('region', { name: 'Suite en ' + point });
  const progress = reader.getByRole('slider', { name: 'Coup de la suite' });
  const live = page.getByTestId('live');
  await expect(progress).toHaveValue('1');
  await expect(live).toContainText('coup 2 : Blanc ' + point);
  await reader.getByRole('button', { name: 'Coup suivant de la suite' }).click({ timeout: 60_000 });
  await expect(progress).toHaveValue('2');
  await expect(live).toContainText('coup 3 : Noir ');
  const reply = await live.innerText();
  await expect(slider).toHaveValue('1');
  await reader.getByRole('button', { name: 'Essayer cette suite' }).click();
  const explorer = page.getByRole('region', { name: 'Explorer une autre suite' });
  await explorer.getByLabel('Adversaire').selectOption('free');
  await explorer.getByRole('button', { name: 'Passer' }).click();
  await expect(live).toContainText('coup 4 : Blanc');
  await explorer.getByRole('button', { name: 'Revenir à l’étude' }).click();
  await expect(progress).toHaveValue('2');
  await expect(live).toHaveText(reply);
  await progress.fill('0');
  await expect(live).toContainText('Coup 1 sur 4 : Noir Q16');
  await expect(slider).toHaveValue('1');
});

test('réflexion : interruption documentée, variante, puis retour au kifu', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await enter(page);
  await openRedEarGame(page);
  await page.getByRole('slider', { name: 'Coup' }).fill('89');
  await page.getByRole('button', { name: 'Réflexion', exact: true }).click();
  const reflection = page.getByRole('region', { name: 'Temps de réflexion' });
  await expect(reflection.getByRole('heading', { name: 'Temps de réflexion' })).toBeFocused();
  await expect(reflection).toContainText('Interruption documentée');
  await reflection.getByLabel('Moment de la partie').selectOption('126');
  await expect(reflection).toContainText('Le temps pris pour le jouer est inconnu');
  await reflection.getByRole('button', { name: 'Jouer le premier coup' }).click();
  await expect(reflection).toContainText('Noir K11');
  await reflection.getByLabel('Suite à examiner').selectOption('1');
  await reflection.getByRole('button', { name: 'Jouer le premier coup' }).click();
  await expect(reflection).toContainText('Variante pédagogique');
  await expect(reflection).toContainText('Coup 127 · Noir G4');
  await reflection.getByRole('button', { name: 'Coup suivant' }).click();
  await expect(reflection).toContainText('Coup 128 · Blanc E18');
  await reflection.getByRole('button', { name: 'Reculer' }).click();
  await expect(reflection).toContainText('Noir G4');
  await reflection.getByRole('button', { name: 'Voir les simulations' }).click();
  const simulation = page.getByRole('region', { name: 'Noir · avant le coup 127' });
  await expect(simulation.getByRole('button', { name: 'Lire les variantes' })).toBeVisible();
  await expect(simulation.locator('.simulation__view')).toHaveAttribute('data-step', '0');
  await simulation.getByRole('button', { name: 'Jouer le coup du kifu' }).click();
  await expect(page.getByRole('slider', { name: 'Coup', exact: true })).toHaveValue('127');
});

test('réflexion : le halo de K11 est expliqué, et la numérotation reste réglable', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await enter(page);
  await openRedEarGame(page);
  await page.getByRole('slider', { name: 'Coup', exact: true }).fill('126');
  await page.getByRole('button', { name: 'Réflexion', exact: true }).click();
  const reflection = page.getByRole('region', { name: 'Temps de réflexion' });
  await reflection.getByLabel('Suite à examiner').selectOption('0');
  await reflection.getByRole('button', { name: 'Jouer le premier coup' }).click();
  await expect(reflection).toContainText('Coup 127 · Noir K11');
  const legend = page.getByLabel('Repères tactiques du goban');
  await expect(legend).toContainText('Coup remarquable');
  await reflection.getByRole('button', { name: 'Halos', exact: true }).click();
  await expect(legend).toHaveCount(0);
  const numbers = page.getByRole('button', { name: 'Numéros', exact: true });
  await expect(numbers).toHaveAttribute('aria-pressed', 'true');
  await numbers.click();
  await expect(numbers).toHaveAttribute('aria-pressed', 'false');
  await numbers.click();
  await expect(numbers).toHaveAttribute('aria-pressed', 'true');
});

test('KataGo : 144 suites, comparaison au kifu et retour depuis une réponse', async ({ page }) => {
  test.slow();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await enter(page);
  await openRedEarGame(page);
  await page.getByRole('slider', { name: 'Coup' }).fill('126');
  await page.getByRole('button', { name: 'Analyser', exact: true }).click();
  const analysis = page.getByRole('region', { name: 'Lire les variantes' });
  await analysis.getByRole('button', { name: 'Lancer KataGo' }).click();
  const started = performance.now();
  const candidates = analysis.locator('.analysis__choice');
  const kifu = candidates.filter({ hasText: 'Coup du kifu' });
  await expect(kifu).toContainText('K11', { timeout: 60_000 });
  const first = performance.now() - started;
  await expect(analysis.getByRole('status')).toContainText('144 suites en deux coups', {
    timeout: 60_000,
  });
  console.log(
    `KataGo K11 : premières propositions ${Math.round(first)} ms, balayage ${Math.round(performance.now() - started)} ms. Kifu : ${await kifu.textContent()}`,
  );
  await expect(candidates).toHaveCount(12);
  await expect(kifu).toContainText('Réponses');
  await kifu.click();
  await expect(analysis.getByRole('heading', { name: 'Blanc au trait' })).toBeVisible();
  const recordedReply = candidates.filter({ hasText: 'Coup du kifu' });
  await expect(recordedReply).toContainText('E18');
  await recordedReply.click();
  await expect(analysis.getByRole('heading', { name: 'Noir au trait' })).toBeVisible();
  await analysis.getByRole('button', { name: 'Départ' }).click();
  await expect(kifu).toContainText('K11');
  await expect(analysis.locator('.analysis__path')).toHaveCount(0);
});

test('lecture longue : 60 coups après K11, bifurcation et retour à la branche', async ({
  page,
}) => {
  test.slow();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await enter(page);
  await openRedEarGame(page);
  await page.getByRole('slider', { name: 'Coup' }).fill('126');
  await expect(page.getByRole('heading', { name: 'Avant le coup 127' })).toBeVisible();
  await page.getByRole('button', { name: 'Examiner cette position' }).click();
  await page.getByRole('button', { name: 'Lire 60 coups d’avance' }).click();
  const reading = page.getByRole('region', { name: 'Lecture longue' });
  await reading.getByRole('radio', { name: 'KataGo' }).check();
  await reading.getByRole('button', { name: 'Lancer KataGo' }).click();
  const start = reading.getByRole('button', { name: /Lire après K11/ });
  await expect(start).toBeVisible({ timeout: 60_000 });
  const initial = performance.now();
  await start.click();
  const slider = reading.getByRole('slider', { name: 'Coup dans la simulation' });
  await expect(slider).toBeVisible({ timeout: 60_000 });
  const first = Math.round(performance.now() - initial);
  await reading.getByRole('button', { name: 'Avancer' }).click();
  await expect(reading.getByRole('heading', { name: 'Noir K11' })).toBeVisible();
  const ownership = reading.getByRole('button', { name: 'Territoires estimés' });
  await ownership.click();
  await expect(ownership).toHaveAttribute('aria-pressed', 'true');
  await expect(reading.getByRole('status')).toHaveText('60 coups disponibles', {
    timeout: 120_000,
  });
  console.log(
    `Lecture K11 : premier coup ${first} ms, 60 coups ${Math.round(performance.now() - initial)} ms`,
  );
  await slider.fill('60');
  await expect(slider).toHaveAttribute('aria-valuetext', 'Coup 60 sur 60');
  await slider.fill('0');
  const alternate = reading.locator('.analysis__choice[aria-pressed="false"]').first();
  const alternatePoint = await alternate.locator('strong').innerText();
  await alternate.click();
  await expect(reading.locator('.analysis__choice[aria-pressed="true"] strong')).toHaveText(
    alternatePoint,
    { timeout: 60_000 },
  );
  await reading.getByRole('button', { name: 'Comparer avec la branche précédente' }).click();
  await expect(reading.locator('.analysis__choice[aria-pressed="true"] strong')).toHaveText('K11');
  await expect(slider).toHaveAttribute('max', '60');
});

test('la réduction des animations conserve les estimations au pas à pas pour les deux camps', async ({
  page,
}) => {
  test.slow();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await enter(page);
  await expect(page.locator('canvas[data-rendered="true"]')).toBeVisible({ timeout: 45_000 });
  const slider = page.locator('input[aria-label="Coup"]');
  for (const [start, anchor, coup, color] of [
    ['78', '79', '80', 'Blanc'],
    // Reprendre directement sur le point fort de Noir après avoir étudié celui de Blanc.
    ['152', '152', '153', 'Noir'],
  ] as const) {
    await slider.fill(start);
    await page.getByRole('button', { name: 'Lecture', exact: true }).click();
    const simulation = page.getByRole('region', { name: color + ' · avant le coup ' + coup });
    const view = simulation.locator('.simulation__view');
    await expect(simulation).toBeVisible({ timeout: 30_000 });
    await expect(simulation.getByRole('button', { name: 'Lire les variantes' })).toBeVisible();
    await expect(view).toHaveAttribute('data-branch', '1', { timeout: 60_000 });
    await expect(view.getByText('Avance estimée')).toBeVisible({ timeout: 60_000 });
    await expect(view).toHaveAttribute('data-step', '0');
    await simulation.getByRole('button', { name: 'Coup simulé suivant' }).click();
    await expect(view).toHaveAttribute('data-step', '1');
    await expect(view).toContainText('Coup simulé ' + coup);
    await expect(page.getByRole('button', { name: 'Numéros', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(view.getByText('Variation pour ' + color)).toBeVisible({ timeout: 60_000 });
    await expect(slider).toHaveValue(anchor);
    await simulation.getByRole('button', { name: 'Jouer le coup du kifu' }).click();
    await expect(slider).toHaveValue(coup);
  }
  const tacticalPauses = page.getByRole('button', { name: 'Coups forts' });
  await tacticalPauses.click();
  await expect(tacticalPauses).toHaveAttribute('aria-pressed', 'false');
  await slider.fill('151');
  await page.getByRole('button', { name: 'Lecture', exact: true }).click();
  // Le rendu logiciel peut monopoliser le fil principal au changement de position.
  await expect
    .poll(async () => Number(await slider.inputValue()), { timeout: 90_000 })
    .toBeGreaterThan(152);
});

test('les simulations se succèdent sur le même goban puis la réponse ouvre sa propre scène', async ({
  page,
}) => {
  test.slow();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await enter(page);
  await expect(page.locator('canvas[data-rendered="true"]')).toBeVisible({ timeout: 45_000 });
  await page.getByRole('button', { name: 'Partie suivante' }).click();
  const slider = page.locator('input[aria-label="Coup"]');
  await slider.fill('86');
  const goban = page.locator('canvas[data-rendered=true]');
  const position = await goban.boundingBox();
  await page.evaluate(() => {
    const live = document.querySelector('[data-testid="live"]')!;
    const observer = new MutationObserver(() => {
      if (live.textContent.includes('Noir F7')) document.body.dataset.sawBlackMove = 'true';
      if (live.textContent.includes('Blanc G7')) {
        document.body.dataset.sawWhiteReply = 'true';
        observer.disconnect();
      }
    });
    observer.observe(live, { childList: true, characterData: true, subtree: true });

    // Journaliser les transitions réelles, même si un clic Playwright dure
    // plus longtemps qu'une variante sur un runner au rendu logiciel.
    const seen: string[] = [];
    const record = (value: string | null) => {
      if (value && value !== seen.at(-1)) seen.push(value);
    };
    const branches = new MutationObserver((changes) => {
      const frames = changes.filter(({ target }) =>
        (target as Element).matches('.simulation__view'),
      );
      for (const frame of frames) record(frame.oldValue);
      record((frames.at(-1)?.target as Element | undefined)?.getAttribute('data-branch') ?? null);
      document.body.dataset.simulatedBranches = seen.join(',');
      if (seen.includes('10')) branches.disconnect();
    });
    branches.observe(document.body, {
      attributes: true,
      attributeOldValue: true,
      attributeFilter: ['data-branch'],
      subtree: true,
    });
  });
  await page.getByRole('button', { name: 'Lecture', exact: true }).click();
  const simulation = page.locator('.simulation');
  await expect(simulation.getByRole('heading')).toContainText('Noir · avant le coup 87', {
    timeout: 30_000,
  });
  await expect(page.locator('.stage')).toHaveAttribute('data-simulation', 'true');
  await expect(goban).toHaveCount(1);
  await expect(simulation.getByRole('heading')).not.toBeFocused();
  expect(await goban.boundingBox()).toEqual(position);
  await expectDockedGoban(page, simulation);
  await expect(simulation.locator('canvas, svg:not(button svg)')).toHaveCount(0);
  const started = performance.now();
  const variant = simulation.locator('.simulation__view');
  await expect(variant).toHaveAttribute('data-branch', '1', { timeout: 60_000 });
  console.log(
    'Première branche du coup 87 visible après ' + Math.round(performance.now() - started) + ' ms',
  );
  await expect(simulation.locator('.simulation__view')).toHaveAttribute(
    'data-step',
    /^(?:[1-9]|1[0-9]|20)$/,
    {
      timeout: 20_000,
    },
  );
  await expect(slider).toHaveValue('86');
  await simulation.getByRole('button', { name: 'Pause des variantes' }).click();
  await expect(simulation.getByRole('button', { name: 'Lire les variantes' })).toBeVisible();
  // La pause peut tomber entre deux variantes, quand aucun coup n'est
  // affiché. Avancer d'un coup en restant en pause avant la comparaison.
  if ((await variant.getAttribute('data-step')) === '0') {
    await simulation
      .getByRole('button', { name: 'Coup simulé suivant' })
      .click({ timeout: 60_000 });
  }
  await expect(variant).toHaveAttribute('data-step', /^(?:[1-9]|1[0-9]|20)$/);
  const pausedStep = await variant.getAttribute('data-step');
  const compare = simulation.getByRole('button', { name: 'Position initiale' });
  await expect(compare).toBeEnabled();
  await compare.click();
  await expect(compare).toHaveAttribute('aria-pressed', 'true');
  await expect(variant).toHaveAttribute('data-step', '0');
  await expect(variant).toContainText('Position initiale · coups du kifu');
  await expect(slider).toHaveValue('86');
  await compare.click();
  await expect(variant).toHaveAttribute('data-step', pausedStep!);
  await expect(variant).toContainText(`Coup simulé ${86 + Number(pausedStep)} ·`);
  await expect(simulation.getByRole('button', { name: 'Coup simulé suivant' })).toBeVisible();
  await simulation.getByRole('button', { name: 'Lire les variantes' }).click();
  const body = page.locator('body');
  for (let i = 2; i <= 10; i++) {
    const sequence = Array.from({ length: i }, (_, index) => String(index + 1));
    await expect
      .poll(
        async () => (await body.getAttribute('data-simulated-branches'))?.split(',').slice(0, i),
        {
          timeout: 60_000,
        },
      )
      .toEqual(sequence);
  }
  await expect(simulation.getByRole('heading')).toContainText('Blanc · avant le coup 88', {
    timeout: 90_000,
  });
  await expect(slider).toHaveValue('87');
  await expect(page.locator('body')).toHaveAttribute('data-saw-black-move', 'true');
  await simulation.getByRole('button', { name: 'Jouer le coup du kifu' }).click();
  await expect(page.locator('body')).toHaveAttribute('data-saw-white-reply', 'true', {
    timeout: 15_000,
  });
});

test('une panne du réseau de variantes conserve la réflexion et permet de la relancer', async ({
  page,
}) => {
  test.slow();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const weights = '**/leela-zero.onnx';
  await page.context().route(weights, (route) => route.fulfill({ status: 503 }));
  await enter(page);
  await page.getByRole('button', { name: 'Partie suivante' }).click();
  const kifu = page.locator('input[aria-label="Coup"]');
  await kifu.fill('86');
  await page.getByRole('button', { name: 'Lecture', exact: true }).click();

  const simulation = page.getByRole('region', { name: 'Noir · avant le coup 87' });
  const retry = simulation.getByRole('button', { name: 'Réessayer les simulations' });
  await expect(retry).toBeVisible({ timeout: 30_000 });
  await expect(simulation.getByRole('status')).toContainText('Leela Zero');
  // L'ancienne sortie automatique révélait le coup après 750 ms d'écran vide.
  await page.waitForTimeout(1500);
  await expect(retry).toBeVisible();
  await expect(kifu).toHaveValue('86');
  await expect(simulation.locator('.simulation__view')).toHaveAttribute('data-step', '0');

  await page.context().unroute(weights);
  const loaded = page.context().waitForEvent('response', {
    predicate: (response) => response.url().endsWith('/leela-zero.onnx') && response.ok(),
    timeout: 60_000,
  });
  await retry.click();
  await loaded;
  const view = simulation.locator('.simulation__view');
  await expect(view).toHaveAttribute('data-branch', '1', { timeout: 60_000 });
  await expect(retry).toHaveCount(0);
  // La reprise automatique doit montrer une pierre et son évaluation sans clic supplémentaire.
  await expect(view.getByText(/^Variation pour (Noir|Blanc)$/)).toBeVisible({ timeout: 60_000 });
  await expect(view).toContainText('Coup simulé');
  await expect(kifu).toHaveValue('86');
  await simulation.getByRole('button', { name: 'Jouer le coup du kifu' }).click();
  await expect(kifu).toHaveValue('87');
});

test('le pupitre d’estimation suit le goban sur portable et mobile', async ({ page }) => {
  test.slow();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1280, height: 720 });
  await enter(page);
  const library = page.locator('.topbar').getByRole('button', { name: 'Parties', exact: true });
  await library.click();
  await page.getByRole('button', { name: 'Partie suivante' }).click();
  const move = page.getByRole('slider', { name: 'Coup', exact: true });
  const canvas = page.locator('canvas[data-rendered="true"]');
  const simulation = page.getByRole('region', { name: 'Noir · avant le coup 87' });
  const settings = simulation.locator('details.simulation__study');
  const branches = simulation.getByRole('combobox', { name: 'Variante affichée' });
  const play = simulation.getByRole('button', { name: 'Lire les variantes' });
  const back = simulation.getByRole('button', { name: 'Jouer le coup du kifu' });

  for (const size of [
    { width: 1280, height: 720 },
    { width: 1440, height: 800 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(size);
    for (const open of [true, false]) {
      const app = page.locator('.app');
      if ((await app.getAttribute('data-panel')) !== (open ? 'open' : 'closed')) {
        if (open) await library.click();
        else await page.getByRole('button', { name: 'Fermer le volet' }).click();
      }
      await expect(app).toHaveAttribute('data-panel', open ? 'open' : 'closed');
      await move.fill('85');
      await page.getByRole('button', { name: 'Coup suivant', exact: true }).click();
      await expect(move).toHaveValue('86');
      const board = await page.locator('.stage__canvas').boundingBox();
      await expect.poll(() => canvas.boundingBox()).toEqual(board);

      await page.getByRole('button', { name: 'Voir les simulations' }).click();
      await expect(simulation.getByRole('heading')).toBeFocused();
      await page.keyboard.press('ArrowRight');
      await expect(simulation.getByRole('heading')).toHaveText('Noir · avant le coup 87');
      await expect(page.locator('input[aria-label="Coup"]')).toHaveValue('86');
      await expect(branches).toBeVisible({ timeout: 60_000 });
      await expect(settings).not.toHaveAttribute('open', '');
      await expect.poll(() => canvas.boundingBox()).toEqual(board);
      await expectDockedGoban(page, simulation);
      for (const control of [branches, play, back]) {
        await expect(control).toBeInViewport({ ratio: 1 });
        await control.click({ trial: true });
      }

      if (size.width === 390 && !open) {
        const projection = simulation.getByRole('slider', { name: 'Coup de la variante' });
        await expect
          .poll(async () => Number(await projection.getAttribute('max')))
          .toBeGreaterThanOrEqual(2);
        await projection.fill('2');
        await expect(simulation.locator('.simulation__view')).toHaveAttribute('data-step', '2');
        await expect(branches).toBeInViewport({ ratio: 1 });
      }
      if (size.width === 1280 && open) {
        await branches.selectOption('1', { timeout: 60_000 });
        await expect(simulation.locator('.simulation__view')).toHaveAttribute('data-branch', '2');
      }
      await settings.locator('summary').click();
      await simulation.getByLabel('Profondeur de la variante').selectOption('32');
      const extend = simulation.getByRole('button', { name: 'Prolonger la variante' });
      await extend.click({ trial: true });
      await expect(back).toBeInViewport({ ratio: 1 });
      await expectDockedGoban(page, simulation);
      if (size.width === 390 && open) {
        await page.getByRole('button', { name: 'Fermer le volet' }).click();
        await expect(app).toHaveAttribute('data-panel', 'closed');
        await expect(simulation.getByRole('heading')).toHaveText('Noir · avant le coup 87');
        await expect(back).toBeInViewport({ ratio: 1 });
      }
      await back.focus();
      await page.keyboard.press('Enter');
      await expect(move).toHaveValue('87');
      await expect(move).toBeFocused();
    }
  }
});

test('import SGF visiteur, entraînement avec le camp choisi et oubli après rechargement', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.getByRole('button', { name: 'Importer un SGF', exact: true }).click();
  const file = page.getByLabel('Importer un fichier SGF');
  await file.setInputFiles({
    name: 'petit.sgf',
    mimeType: 'application/x-go-sgf',
    buffer: Buffer.from('(;SZ[9];B[cc])'),
  });
  await expect(page.getByRole('alert')).toContainText('19 × 19');
  await file.setInputFiles({
    name: 'finale.sgf',
    mimeType: 'application/x-go-sgf',
    buffer: Buffer.from(
      '(;FF[4]GM[1]CA[UTF-8]SZ[19]PB[Alice]PW[Émile]KM[6.5];B[pd];W[dd]TE[2];B[ab];W[bb];B[ba];W[dp];B[cb];W[pp];B[bc])',
    ),
  });

  const card = page.getByRole('region', { name: 'Partie en cours' });
  await expect(card).toContainText('Alice');
  await expect(card).toContainText('Émile');
  await expect(card).toContainText('6,5');
  await expect(card).not.toContainText('Shūsaku');
  await page.getByRole('button', { name: 'Deviner', exact: true }).click();
  await page.getByLabel('Camp à deviner').selectOption('W');
  await expect(page.getByRole('heading', { name: 'Jouer comme Émile' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Montrer le coup' })).toBeVisible({
    timeout: 20_000,
  });
  await page.getByRole('button', { name: 'Montrer le coup' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Émile a joué' })).toContainText('D16');

  await page
    .getByRole('navigation', { name: 'Volets' })
    .getByRole('button', { name: 'Parties' })
    .click();
  await expect(page.getByRole('heading', { name: 'Mes parties' })).toBeVisible();
  await page.getByRole('searchbox').fill('Émile');
  // La partie importée reste consultable pendant la session, tesuji compris.
  await page.getByRole('button', { name: /Alice — Émile/ }).click();
  await page
    .getByRole('navigation', { name: 'Volets' })
    .getByRole('button', { name: 'Réflexion' })
    .click();
  const reflection = page.getByRole('region', { name: 'Temps de réflexion' });
  await expect(reflection).toContainText('Très bon coup');
  await expect(reflection).toContainText('Position après le coup 1');
  await reflection.getByRole('button', { name: 'Jouer le premier coup' }).click();
  await expect(reflection).toContainText('Coup 2 · Blanc D16');
  await page.reload();
  await page.getByRole('button', { name: 'Importer un SGF', exact: true }).click();
  await page.getByRole('searchbox').fill('Émile');
  await expect(page.getByRole('button', { name: /Alice — Émile/ })).toHaveCount(0);
});

test('Leela Zero lit une partie importée, projette ses coups et rend la main au kifu', async ({
  page,
}) => {
  test.slow();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.getByRole('button', { name: 'Importer un SGF', exact: true }).click();
  await page.getByLabel('Importer un fichier SGF').setInputFiles({
    name: 'leela.sgf',
    mimeType: 'application/x-go-sgf',
    buffer: Buffer.from('(;SZ[19]PB[Alice]PW[Émile]KM[0.5];B[pd];W[dd];B[qp];W[dp])'),
  });
  await page.getByRole('slider', { name: 'Coup', exact: true }).fill('2');
  await page.getByRole('button', { name: 'Analyser', exact: true }).click();
  await page.getByRole('button', { name: 'Lire 60 coups d’avance' }).click();
  const reading = page.getByRole('region', { name: 'Lecture longue' });
  await expect(reading.getByRole('radio', { name: 'Leela Zero' })).toBeChecked();
  await expect(reading).toContainText('komi fixe de 7,5');
  await reading.getByRole('button', { name: 'Lancer Leela Zero' }).click();
  await expect(reading.getByLabel('Recherche par position')).toHaveValue('32', { timeout: 60_000 });
  await reading.getByRole('button', { name: 'Calculer la suite' }).click();
  const choices = reading.locator('.analysis__choice');
  await expect(choices.first()).toContainText('Chances de Noir', { timeout: 60_000 });
  await expect(choices.first()).toContainText('visite');
  const chosen = await choices.first().locator('strong').innerText();
  await reading.getByRole('button', { name: 'Arrêter le calcul' }).click();
  await reading.getByRole('button', { name: 'Avancer' }).click();
  await expect(reading.getByRole('heading', { name: 'Noir ' + chosen, exact: true })).toBeVisible();
  await expect(reading.getByRole('button', { name: 'Territoires estimés' })).toHaveCount(0);
  await reading.getByLabel('Recherche par position').selectOption('128');
  await expect(reading.getByRole('slider')).toHaveCount(0);
  await reading.getByRole('button', { name: 'Revenir à l’analyse' }).click();
  await page.getByRole('button', { name: 'Revenir au kifu' }).click();
  await expect(page.getByRole('slider', { name: 'Coup', exact: true })).toHaveValue('2');
});

test('après un abandon, calculer une suite et retrouver le dernier coup du SGF', async ({
  page,
}) => {
  test.slow();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.getByRole('button', { name: 'Importer un SGF', exact: true }).click();
  const filter = page.getByRole('checkbox', { name: 'Parties terminées par abandon' });
  await filter.check();
  await expect(page.locator('.library__count')).toContainText('178 parties');
  await page.getByLabel('Importer un fichier SGF').setInputFiles('data/cwi/007.sgf');
  const card = page.getByRole('region', { name: 'Partie en cours' });
  await card.getByRole('button', { name: 'Continuer après l’abandon' }).click();
  const reading = page.getByRole('region', { name: 'Lecture longue' });
  await expect(reading).toContainText('Dernier coup enregistré · 194');
  await expect(reading).toContainText('Blanc au trait');
  await reading.getByRole('button', { name: 'Comparer 10 variantes de 20 coups' }).click();
  const comparison = page.getByRole('region', { name: 'Variantes après l’abandon' });
  await expect(page.locator('.stage')).toHaveAttribute('data-simulation', 'true');
  const branches = comparison.getByLabel('Variante affichée');
  await expect(branches.locator('option')).toHaveCount(10, { timeout: 240_000 });
  const starts = (await branches.locator('option').allTextContents()).map(
    (label) => label.split(' · ')[1],
  );
  expect(starts.every(Boolean)).toBe(true);
  expect(new Set(starts).size).toBe(10);
  await expect(comparison).toContainText('Meilleur départ sur 10 coups évalués', {
    timeout: 60_000,
  });
  await expect(branches.locator('option').first()).toHaveText(/1 · F7 · [−-]7,3 pt/);
  await expect(branches.locator('option').nth(2)).toHaveText(/3 · E12 · [−-]10,6 pt/);
  await comparison.getByRole('button', { name: 'Voir la variante en F7' }).click();
  const simulated = comparison.locator('.simulation__view');
  await expect(simulated).toContainText('Coup simulé 195 · Blanc F7');
  await expect(simulated.getByText('Avance estimée').locator('..')).toContainText('Noir +45,7 pt');
  await expect(simulated.getByText('Variation pour Blanc').locator('..')).toContainText(
    /[−-]7,3 pt/,
  );
  await expect(simulated.getByText('Komi d’équilibre estimé').locator('..')).toContainText(
    '45,7 pt pour Blanc',
  );
  const projection = comparison.getByRole('slider', { name: 'Coup de la variante' });
  for (let i = 0; i < starts.length; i++) {
    await branches.selectOption(String(i));
    await expect(projection).toHaveAttribute('max', '20', { timeout: 30_000 });
  }
  await branches.selectOption('0');
  await projection.fill('20');
  await comparison.getByRole('button', { name: 'Coup simulé suivant' }).click();
  await expect(simulated).toHaveAttribute('data-branch', '2');
  await expect(simulated).toHaveAttribute('data-step', '1');
  await expect(simulated).toContainText('Coup simulé 195 ·');
  await branches.selectOption(String(starts.length - 1));
  await projection.fill('20');
  await expect(comparison.locator('.simulation__view')).toHaveAttribute('data-step', '20');
  await comparison.getByRole('button', { name: 'Revenir à la lecture longue' }).click();
  await expect(page.locator('.stage')).toHaveAttribute('data-simulation', 'false');
  await expect(reading).toContainText('Dernier coup enregistré · 194');
  await reading.getByLabel('Profondeur de la suite').selectOption('240');
  await reading.getByLabel('Profondeur de la suite').selectOption('more');
  await expect(reading.getByLabel('Profondeur de la suite')).toHaveValue('300');
  await reading.getByRole('button', { name: 'Calculer la suite après l’abandon' }).click();
  const choices = reading.locator('.analysis__choice');
  await expect(choices.first()).toBeVisible({ timeout: 60_000 });
  await reading.getByRole('button', { name: 'Arrêter le calcul' }).click();
  const first = await choices.first().locator('strong').innerText();
  const count = await choices.count();
  await reading.getByRole('button', { name: 'Chercher d’autres coups' }).click();
  await expect.poll(() => choices.count(), { timeout: 60_000 }).toBeGreaterThan(count);
  expect(await choices.first().locator('strong').innerText()).toBe(first);
  await reading.getByRole('button', { name: 'Revenir au kifu' }).click();
  await expect(page.getByRole('slider', { name: 'Coup', exact: true })).toHaveValue('194');
  await expect(card).toContainText('abandon');
});

test('le récit du mentor suit les parties importées et ne consulte une biographie que sur demande', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const requested: string[] = [];
  await page.route('https://fr.wikipedia.org/w/api.php?**', async (route) => {
    const name = new URL(route.request().url()).searchParams.get('titles')!;
    requested.push(name);
    await route.fulfill({
      json: {
        query: {
          pages: [{ ns: 0, title: name, lastrevid: 42, extract: 'Notice de démonstration.' }],
        },
      },
      headers: { 'access-control-allow-origin': '*' },
    });
  });
  await enter(page);
  await page.getByRole('button', { name: 'Importer les parties de mon mentor' }).click();
  await page.getByLabel('Importer un fichier SGF').setInputFiles({
    name: 'partie-mentor.sgf',
    mimeType: 'application/x-go-sgf',
    buffer: Buffer.from(
      '(;FF[4]GM[1]SZ[19]PB[Go Seigen]PW[Élève]DT[1951-02]GN[Étude privée];B[pd];W[dd];B[qp])',
    ),
  });
  await page.locator('.topbar').getByRole('button', { name: 'Récit', exact: true }).click();
  const chooser = page.getByLabel('Joueur du récit');
  await chooser.selectOption({ label: 'Go Seigen' });
  const story = page.getByRole('article', { name: 'Parcours de Go Seigen' });
  await expect(story).toContainText('février 1951');
  expect(requested).toEqual([]);
  await story.getByText('Associer une biographie', { exact: true }).click();
  await story.getByRole('button', { name: 'Chercher sur Wikipédia' }).click();
  await story.getByRole('button', { name: 'Associer cette notice à Go Seigen' }).click();
  const source = story.getByRole('link', { name: 'Go Seigen · Wikipédia (fr)' });
  await expect(source).toHaveAttribute('href', 'https://fr.wikipedia.org/w/index.php?oldid=42');
  await chooser.selectOption('history');
  await expect(page.getByRole('heading', { name: 'L’enfant d’Innoshima' })).toBeVisible();
  await chooser.selectOption({ label: 'Go Seigen' });
  await expect(source).toBeVisible();
  await story.getByRole('button', { name: /Rejouer la partie/ }).click();
  await expect(page.getByRole('region', { name: 'Partie en cours' })).toContainText('Élève');
  expect(requested).toEqual(['Go Seigen']);
});

test('le carnet visiteur révise durant la session et ne conserve pas son activité après rechargement', async ({
  page,
}) => {
  const w = watch(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.setFixedTime(new Date(2026, 10, 25, 12));
  await enter(page);
  const nav = page.getByRole('navigation', { name: 'Volets' });
  await nav.getByRole('button', { name: 'Carnet' }).click();
  const notebook = page.getByRole('complementary', { name: 'Carnet' });
  await expect(notebook.getByRole('heading', { name: 'Carnet du dojo' })).toBeVisible();
  await notebook.getByRole('button', { name: 'Deviner depuis la position affichée' }).click();
  await page.getByRole('button', { name: 'Montrer le coup' }).click();
  await nav.getByRole('button', { name: 'Carnet' }).click();
  await expect(notebook).toContainText('0 XP');
  await expect(notebook).toContainText('1 / 7 jours d’entraînement');
  await expect(notebook).toContainText('Aucune révision due');

  await page.clock.setFixedTime(new Date(2026, 10, 26, 12));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(notebook).toContainText('1 position à reprendre');
  await expect(notebook).toContainText('Coup 1');
  await notebook.getByRole('button', { name: 'Réviser le prochain coup' }).click();
  await expect(page.getByRole('slider', { name: 'Coup', exact: true })).toHaveValue('0');
  await expect(page.getByRole('region', { name: 'Jouer comme Shūsaku' })).toContainText(
    'joue-t-il le coup 1',
  );
  await page.getByText('Saisir une coordonnée', { exact: true }).click();
  const coord = page.getByLabel('Intersection (par ex. D4)');
  await coord.fill('I16');
  await coord.press('Enter');
  await expect(page.getByRole('alert')).toContainText('sans colonne I');
  await coord.fill('R16');
  await coord.press('Enter');
  await expect(page.getByRole('region', { name: 'Jouer comme Shūsaku' })).toContainText(
    'Exact, du premier coup.',
  );
  await nav.getByRole('button', { name: 'Carnet' }).click();
  await expect(notebook).toContainText('3 XP');
  await expect(notebook).toContainText('2 / 7 jours d’entraînement');
  await expect(notebook).toContainText('Aucune révision due');
  await page.reload();
  await page.getByRole('button', { name: 'Entrer au dojo' }).click();
  await expect(notebook).toContainText('0 XP');
  expect(w.problems).toEqual([]);
  expect(w.foreign).toEqual([]);
});

test('les numéros sont actifs sur un kifu de 721 coups et leur désactivation survit au rechargement', async ({
  page,
}, testInfo) => {
  const w = watch(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.getByRole('button', { name: 'Importer un SGF', exact: true }).click();
  await page.getByLabel('Importer un fichier SGF').setInputFiles({
    name: 'kifu-long.sgf',
    mimeType: 'application/x-go-sgf',
    buffer: Buffer.from(
      '(;FF[4]GM[1]SZ[19]PB[Numéro long]PW[Blanc]' + ';B[];W[]'.repeat(360) + ';B[jj])',
    ),
  });
  const slider = page.getByRole('slider', { name: 'Coup', exact: true });
  await expect(slider).toHaveAttribute('max', '721');
  await slider.fill('721');
  await page.getByRole('button', { name: 'Dessus', exact: true }).click();
  const numbers = page.getByRole('button', { name: 'Numéros', exact: true });
  await expect(numbers).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('live')).toContainText('Coup 721 sur 721 : Noir K10');
  const canvas = page.locator('canvas[data-rendered="true"]');
  await expect(canvas).toBeVisible({ timeout: 45_000 });
  if (process.env.GOBAN_VISUAL_PROOF) {
    await canvas.screenshot({ path: testInfo.outputPath('coup-721.png') });
  }
  await numbers.click();
  await expect(numbers).toHaveAttribute('aria-pressed', 'false');
  await page.reload();
  await page.getByRole('button', { name: 'Entrer au dojo' }).click();
  await expect(numbers).toHaveAttribute('aria-pressed', 'false');
  expect(w.problems).toEqual([]);
  expect(w.foreign).toEqual([]);
});

test('leçon : trouver la dernière liberté au clavier, puis comparer avec le vrai modèle KataGo', async ({
  page,
}) => {
  test.slow();
  const w = watch(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await enter(page);
  await page
    .getByRole('navigation', { name: 'Volets' })
    .getByRole('button', { name: 'Carnet' })
    .click();
  await page.getByRole('button', { name: 'Commencer la leçon' }).click();
  const lesson = page.getByRole('region', { name: 'La dernière liberté' });
  const slider = page.getByRole('slider', { name: 'Coup', exact: true });
  await expect(slider).toHaveValue('83');
  await expect(lesson).toContainText('pierre noire en P13');
  await expect(lesson.getByText(/O13/)).toHaveCount(0);
  await lesson.getByText('Saisir une coordonnée', { exact: true }).click();
  const point = lesson.getByLabel('Intersection (par ex. D4)');
  await point.fill('O13');
  await point.press('Enter');
  await expect(slider).toHaveValue('84');
  await expect(lesson).toContainText('la pierre noire est retirée');
  await lesson.getByRole('button', { name: 'Comparer les suites avec KataGo' }).click();
  const study = page.getByRole('region', { name: 'Étude du kifu' });
  await expect(slider).toHaveValue('83');
  await expect(study.getByRole('button', { name: 'Explorer avec Leela Zero' })).toBeVisible();
  const ranking = study.getByRole('table', { name: 'Premiers coups évalués', exact: true });
  await expect(ranking).toBeVisible({ timeout: 90_000 });
  await expect(study).toContainText('Coup du kifu');
  await expect(study.getByText(/KataGo estime le score pour Blanc/)).toBeVisible();
  expect(w.problems).toEqual([]);
  expect(w.foreign).toEqual([]);
});

test.describe('leçon sur téléphone tactile', () => {
  test.use({ viewport: { width: 393, height: 690 }, isMobile: true, hasTouch: true });

  test('le goban reste jouable et les commandes ne recouvrent pas la leçon', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await page.getByRole('button', { name: 'Entrer au dojo' }).click();
    await page.getByRole('button', { name: 'Commencer la leçon' }).click();
    const lesson = page.getByRole('region', { name: 'La dernière liberté' });
    const canvas = page.locator('canvas[data-rendered="true"]');
    await expect(canvas).toBeVisible({ timeout: 45_000 });
    await expect(lesson).toBeVisible();
    await expect
      .poll(async () =>
        page.evaluate(() => {
          const board = document.querySelector('.stage__canvas')!;
          const r = board.getBoundingClientRect();
          const header = document.querySelector('.topbar')!.getBoundingClientRect();
          const prompt = document.querySelector('.mode')!.getBoundingClientRect();
          const dock = document.querySelector('.dock')!.getBoundingClientRect();
          const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
          return {
            navAboveBoard: header.bottom <= r.top + 1,
            boardHeight: r.height >= window.innerHeight * 0.35,
            boardTappable: hit?.tagName === 'CANVAS',
            lessonBelowBoard: prompt.top >= r.bottom - 1,
            dockBelowLesson: dock.top >= prompt.bottom - 1,
            noHorizontalOverflow: document.documentElement.scrollWidth <= window.innerWidth,
          };
        }),
      )
      .toEqual({
        navAboveBoard: true,
        boardHeight: true,
        boardTappable: true,
        lessonBelowBoard: true,
        dockBelowLesson: true,
        noHorizontalOverflow: true,
      });
    await expect(lesson.getByRole('heading', { name: 'La dernière liberté' })).toBeInViewport();
    // Toucher O13 dans la vue de dessus cadrée pour ce téléphone, sans saisie textuelle.
    // Attendre la mise à jour du tampon WebGL après le changement de taille de la scène.
    await expect
      .poll(() =>
        canvas.evaluate((element: HTMLCanvasElement) => {
          const rect = element.getBoundingClientRect();
          const stage = element.closest('.stage__canvas')!.getBoundingClientRect();
          return (
            Math.abs(rect.height - stage.height) < 1 &&
            Math.abs(rect.width - stage.width) < 1 &&
            Math.abs(element.height / element.width - rect.height / rect.width) < 0.01
          );
        }),
      )
      .toBe(true);
    const board = await canvas.boundingBox();
    if (!board) throw new Error('Goban hors affichage');
    await canvas.tap({ position: { x: board.width * 0.644, y: board.height * 0.36 } });
    await expect(lesson).toContainText('la pierre noire est retirée');
    await expect(page.getByRole('slider', { name: 'Coup', exact: true })).toHaveValue('84');
  });
});

test('parcours individualisé visiteur : compétences dans la session, oubli après actualisation', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.setFixedTime(new Date(2026, 10, 27, 12));
  await page.goto('/');
  await page.getByRole('button', { name: 'Entrer au dojo' }).click();
  const curriculum = page.getByRole('region', { name: 'Répertoire de micro-leçons de kifu' });
  await expect(curriculum).toContainText('0 / 4 exercices');
  await expect(curriculum).toContainText('Niveau 1');
  await expect(curriculum).toContainText('Niveau 2');
  await expect(curriculum).toContainText('À travailler maintenant : La dernière liberté');
  await curriculum.getByRole('button', { name: 'Commencer la leçon' }).click();
  const first = page.getByRole('region', { name: 'La dernière liberté' });
  await first.getByText('Saisir une coordonnée', { exact: true }).click();
  const answer = first.getByLabel('Intersection (par ex. D4)');
  await answer.fill('O13');
  await answer.press('Enter');
  await expect(first).toContainText('Exact, du premier coup.');
  await first.getByRole('button', { name: 'Terminer la leçon' }).click();
  await page
    .getByRole('navigation', { name: 'Volets' })
    .getByRole('button', { name: 'Carnet' })
    .click();
  await expect(curriculum).toContainText('1 / 4 exercices');
  await expect(curriculum).toContainText('Libertés et capture · 1 / 2');
  await expect(curriculum).toContainText('Connexion et sauvetage · 0 / 2');
  await expect(curriculum).toContainText('À travailler maintenant : Relier pour sauver');
  await curriculum.getByRole('button', { name: 'Commencer la leçon' }).click();
  await expect(page.getByRole('region', { name: 'Relier pour sauver' })).toContainText(
    'Q14 et Q15',
  );
  await expect(page.getByRole('slider', { name: 'Coup', exact: true })).toHaveValue('80');
  await page.clock.setFixedTime(new Date(2026, 10, 28, 12));
  await page.reload();
  await page.getByRole('button', { name: 'Entrer au dojo' }).click();
  await expect(curriculum).toContainText('0 / 4 exercices');
  await expect(curriculum).toContainText('À travailler maintenant : La dernière liberté');
});

test.describe('école de go sur mobile', () => {
  test.use({
    viewport: { width: 393, height: 690 },
    isMobile: true,
    hasTouch: true,
    acceptDownloads: true,
  });
  test('972 exercices réels, capture en trois coups et progression visiteur éphémère', async ({
    page,
  }) => {
    test.slow();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await page.getByRole('button', { name: 'Entrer au dojo' }).click();
    await page.getByRole('button', { name: 'Entrer dans l’école' }).click();
    await expect(page.getByRole('heading', { name: 'École de go', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Commencer ma séance' }).click();
    await expect(
      page.getByRole('heading', {
        name: /Combien de libertés a la chaîne qui contient la pierre en E4/,
      }),
    ).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(() => {
          const question = document
            .querySelector('#school-exercise-title')!
            .getBoundingClientRect();
          const board = document.querySelector('.school-board')!.getBoundingClientRect();
          return (
            question.bottom <= board.top &&
            question.top >= 0 &&
            board.bottom <= innerHeight &&
            document.documentElement.scrollWidth <= innerWidth
          );
        }),
      )
      .toBe(true);
    await expect(page.locator('.school-solution-point')).toHaveCount(0);
    await page.getByRole('button', { name: '4', exact: true }).click();
    await expect(page.getByRole('status')).toContainText('Réussi sans aide');
    await expect(page.locator('.school-solution-point')).toHaveCount(4);
    await page.getByRole('button', { name: '← Programme' }).click();
    await expect(page.getByText('1 / 972', { exact: false }).first()).toBeVisible();
    await page.getByRole('button', { name: 'Programme complet' }).click();
    await page
      .getByRole('button', { name: 'Travailler : Lire une capture en trois coups' })
      .click();
    await expect(
      page.getByRole('heading', { name: /Forcez la capture du groupe en K5/ }),
    ).toBeVisible();
    // Position historique s042 après 152, L5–K6–H6 est une défense prouvée.
    const grid = page.getByRole('group', { name: 'Position du kifu, goban interactif' });
    await grid.getByRole('button', { name: 'L5, vide', exact: true }).tap();
    await expect(
      page.getByRole('heading', { name: 'Terminez la capture du groupe.' }),
    ).toBeVisible();
    await expect(grid.getByRole('button', { name: /K6, blanc, coup 154/ })).toBeVisible();
    await grid.getByRole('button', { name: 'H6, vide', exact: true }).tap();
    await expect(page.getByRole('status')).toContainText('Réussi sans aide');
    await expect(grid.getByRole('button', { name: /H6, noir, coup 155/ })).toBeVisible();
    await page.getByRole('button', { name: '← Programme' }).click();
    await expect(page.getByText('2 / 972', { exact: false }).first()).toBeVisible();
    await page.getByRole('button', { name: 'Sauvegarde', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Exporter la progression' })).toBeDisabled();
    await expect(page.getByLabel('Restaurer une sauvegarde de l’école')).toBeDisabled();
    await page.reload();
    await page.getByRole('button', { name: 'Entrer au dojo' }).click();
    await page.getByRole('button', { name: 'Entrer dans l’école' }).click();
    await expect(page.getByText('0 / 972', { exact: false }).first()).toBeVisible();
  });
});

test.describe('cursus avancé et application', () => {
  test.use({ viewport: { width: 393, height: 690 }, isMobile: true, hasTouch: true });
  test('vie et mort, preuve shichō numérotée, stratégie KataGo et yose', async ({ page }) => {
    test.slow();
    const w = watch(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await page.getByRole('button', { name: 'Entrer au dojo' }).click();
    await page.getByRole('button', { name: 'Entrer dans l’école' }).click();
    await page.getByRole('button', { name: 'Programme complet' }).click();
    await expect(page.getByText(/972 exercices tirés de 172 parties/)).toBeVisible();
    await page.getByRole('button', { name: 'Travailler : Reconnaître deux yeux' }).click();
    await page.getByRole('button', { name: 'Non démontré' }).tap();
    await expect(page.getByRole('status')).toContainText('Réussi sans aide');
    await expect(page.getByText(/Cela ne démontre pas sa mort/)).toBeVisible();
    await page.getByRole('button', { name: '← Programme' }).click();
    await page
      .getByRole('button', { name: 'Travailler : Le sacrifice et la reprise (uttegaeshi)' })
      .click();
    const grid = page.getByRole('group', { name: 'Position du kifu, goban interactif' });
    await grid.getByRole('button', { name: 'M3, vide', exact: true }).tap();
    await expect(
      page.getByRole('heading', { name: 'Reprenez les pierres adverses.' }),
    ).toBeVisible();
    await grid.getByRole('button', { name: 'M3, vide', exact: true }).tap();
    await expect(page.getByRole('status')).toContainText('Réussi sans aide');
    await expect(grid.getByRole('button', { name: /M3, noir, coup 177/ })).toBeVisible();
    await page.getByRole('button', { name: '← Programme' }).click();
    await page.getByRole('button', { name: 'Travailler : Lire un escalier (shichō)' }).click();
    await page.getByLabel('Jouez sur le goban ou saisissez une coordonnée').fill('M18');
    await page.getByRole('button', { name: 'Proposer' }).click();
    await expect(page.getByRole('status')).toContainText('Réussi sans aide');
    const proof = page.getByLabel('Lire la preuve numérotée');
    await expect(proof).toContainText('1 / 5 coups');
    for (let i = 0; i < 4; i++) await proof.getByRole('button', { name: 'Coup suivant' }).tap();
    await expect(proof).toContainText('5 / 5 coups');
    await expect(grid.getByRole('button', { name: /P19, noir, coup 109/ })).toBeVisible();
    await page.getByRole('button', { name: '← Programme' }).click();
    await page
      .getByRole('button', { name: 'Travailler : Distribuer ses forces au fuseki' })
      .click();
    await page.getByLabel('Autre coup à comparer').fill('R4');
    await page.getByRole('button', { name: 'Comparer avec KataGo' }).click();
    const comparison = page.getByRole('table', { name: 'Comparaison stratégique KataGo' });
    await expect(comparison).toBeVisible({ timeout: 90_000 });
    await expect(comparison.getByRole('row', { name: /R4 · Vous · Kifu/ })).toBeVisible();
    await page.getByRole('button', { name: '← Programme' }).click();
    await page.getByRole('button', { name: 'Travailler : Captures en fin de partie' }).click();
    await page.getByRole('button', { name: '1', exact: true }).tap();
    await expect(page.getByRole('status')).toContainText('Réussi sans aide');
    await page.getByRole('button', { name: '← Programme' }).click();
    await page.getByRole('button', { name: 'Ateliers libres' }).click();
    await page.getByRole('button', { name: 'Atelier de comptage japonais' }).click();
    await page.getByRole('button', { name: 'Calculer sous ces hypothèses' }).click();
    await expect(page.getByRole('alert')).toContainText('Indiquez un komi');
    await page.getByRole('spinbutton').fill('0');
    await page.getByRole('checkbox', { name: /Je confirme cette hypothèse/ }).check();
    await page.getByRole('button', { name: 'Calculer sous ces hypothèses' }).click();
    await expect(page.getByRole('status')).toContainText('Décompte conditionnel');
    await page.getByRole('button', { name: '← Programme' }).click();
    await page.getByRole('button', { name: 'Mon parcours' }).click();
    await expect(page.getByText('5 / 972', { exact: false }).first()).toBeVisible();
    expect(w.problems).toEqual([]);
    expect(w.foreign).toEqual([]);
  });
  test('partie visiteur Leela Zero, reprise de session et véritable revue KataGo', async ({
    page,
  }) => {
    test.slow();
    const w = watch(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await page.getByRole('button', { name: 'Entrer au dojo' }).click();
    await page.getByRole('button', { name: 'Entrer dans l’école' }).click();
    await page.getByRole('button', { name: 'Ateliers libres' }).click();
    await page.getByRole('button', { name: 'Jouer une partie complète' }).click();
    const training = page.getByRole('region', { name: 'Partie d’entraînement' });
    await training.getByLabel(/Budget de recherche de la prochaine partie/).selectOption('8');
    await training.getByRole('button', { name: 'Jouer Noir' }).click();
    await training
      .getByRole('group', { name: 'Goban interactif' })
      .getByRole('button', { name: 'D4, vide', exact: true })
      .tap();
    await expect(training.getByRole('status')).toContainText('2 coups', { timeout: 90_000 });
    await training.getByRole('button', { name: 'Retour à l’école' }).click();
    await page.getByRole('button', { name: 'Jouer une partie complète' }).click();
    await expect(training.getByRole('status')).toContainText('2 coups');
    await expect(
      training
        .getByRole('group', { name: 'Goban interactif' })
        .getByRole('button', { name: 'D4, Noir, coup 1', exact: true }),
    ).toBeVisible();
    page.once('dialog', (d) => d.accept());
    await training.getByRole('button', { name: 'Abandonner', exact: true }).click();
    await expect(training.getByText('Blanc gagnant par abandon')).toBeVisible();
    await training.getByRole('button', { name: 'Charger KataGo' }).click();
    await expect(training.getByRole('button', { name: 'Analyser le prochain coup' })).toBeEnabled({
      timeout: 90_000,
    });
    await training.getByRole('button', { name: 'Analyser le prochain coup' }).click();
    await expect(training.getByText('1 / 1 de tes coups analysés.')).toBeVisible({
      timeout: 90_000,
    });
    await expect(training.getByText(/perte estimée .* pts/)).toBeVisible();
    await training.getByRole('button', { name: 'Travailler ce thème' }).click();
    await expect(
      page.getByRole('heading', { name: /Quel secteur peu occupé développer maintenant/ }),
    ).toBeVisible();
    expect(w.problems).toEqual([]);
    expect(w.foreign).toEqual([]);
  });
});

test('le carnet déclenche une séance réelle de l’école et reprend ses erreurs à échéance', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.setFixedTime(new Date(2026, 10, 27, 12));
  await page.goto('/');
  await page.getByRole('button', { name: 'Entrer au dojo' }).click();
  const guided = page.getByRole('region', { name: 'Ma prochaine séance' });
  await expect(guided).toContainText('Niveau conseillé : 1 / 9');
  await expect(guided).toContainText('Nouvel exercice : Compter les libertés');
  await guided.getByRole('button', { name: 'Reprendre mon parcours guidé' }).click();
  await expect(
    page.getByRole('heading', {
      name: /Combien de libertés a la chaîne qui contient la pierre en E4/,
    }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Voir l’explication' }).click();
  await page.getByRole('button', { name: 'Retour au dojo' }).click();
  await expect(guided).toContainText('1 / 972 exercices travaillés');
  await expect(guided).toContainText('0 révisions');
  await page.clock.setFixedTime(new Date(2026, 10, 28, 12));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(guided).toContainText('1 révision');
  await expect(guided).toContainText('Révision : Compter les libertés');
  await guided.getByRole('button', { name: 'Reprendre mon parcours guidé' }).click();
  await expect(
    page.getByRole('heading', {
      name: /Combien de libertés a la chaîne qui contient la pierre en E4/,
    }),
  ).toBeVisible();
  await page.getByRole('button', { name: '4', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Réussi sans aide');
});

test('la correction d’une zone vide montre les points comptés, sans les déclarer territoire', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.getByRole('button', { name: 'Entrer au dojo' }).click();
  await page.getByRole('button', { name: 'Entrer dans l’école' }).click();
  await page.getByRole('button', { name: 'Programme complet' }).click();
  await page
    .getByRole('button', { name: 'Travailler : Compter les points d’une zone vide' })
    .click();
  await expect(page.getByRole('heading', { name: /Comptez aussi ce point/ })).toBeVisible();
  await expect(
    page.getByText('Le point « ? » est le point de départ de la zone vide.', { exact: false }),
  ).toBeVisible();
  await expect(page.locator('.school-solution-point')).toHaveCount(0);
  await page.getByRole('button', { name: 'Voir l’explication' }).click();
  await expect(page.locator('.school-solution-point').first()).toBeVisible();
  await expect(page.getByText(/La zone contient \d+ points? vides? : [A-T]\d+/)).toBeVisible();
  await expect(page.getByText(/Ce constat ne détermine pas le territoire final/)).toBeVisible();
});

test('les libertés partagées sont proposées dès le deuxième exercice et révélées après la réponse', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.getByRole('button', { name: 'Entrer au dojo' }).click();
  await page.getByRole('button', { name: 'Entrer dans l’école' }).click();
  await page.getByRole('button', { name: 'Programme complet' }).click();
  const chapter = page.getByRole('button', { name: 'Travailler : Compter les libertés' });
  await chapter.click();
  await page.getByRole('button', { name: '4', exact: true }).click();
  await page.getByRole('button', { name: '← Programme' }).click();
  await chapter.click();
  await expect(page.getByRole('heading', { name: /pierre en P14/ })).toBeVisible();
  await expect(page.locator('.school-solution-point')).toHaveCount(0);
  // O14 touches two stones: summing individual liberties would give five instead of four.
  await page.getByRole('button', { name: '5', exact: true }).click();
  await expect(page.getByRole('status')).not.toContainText('Réussi');
  await expect(page.locator('.school-solution-point')).toHaveCount(0);
  await page.getByRole('button', { name: '4', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Réussi après entraînement');
  await expect(page.locator('.school-solution-point')).toHaveCount(4);
  for (const point of ['P16', 'N15', 'O14', 'P13'])
    await expect(
      page.getByRole('button', { name: `${point}, vide, point de la correction` }),
    ).toBeVisible();
});

test('tsumego long : le dernier problème exige treize décisions avant de créditer la capture', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.getByRole('button', { name: 'Entrer au dojo' }).click();
  await page.getByRole('button', { name: 'Entrer dans l’école' }).click();
  await page.getByRole('button', { name: 'Programme complet' }).click();
  await page.getByText('Choisir un problème de lecture longue', { exact: true }).click();
  await page.getByRole('button', { name: 'Problème 40 · 25 demi-coups' }).click();
  await expect(page.getByRole('heading', { name: /25 demi-coups/ })).toBeVisible();
  const grid = page.getByRole('group', { name: 'Position du kifu, goban interactif' });
  const coordinate = page.getByLabel('Jouez sur le goban ou saisissez une coordonnée');
  const attacks = [
    'L9',
    'K11',
    'H10',
    'J12',
    'G11',
    'H13',
    'F12',
    'G14',
    'E13',
    'F15',
    'D14',
    'E16',
    'D16',
  ];
  for (const [index, point] of attacks.entries()) {
    await coordinate.fill(point);
    await page.getByRole('button', { name: 'Proposer' }).click();
    if (index < attacks.length - 1) {
      await expect(page.getByRole('status')).toContainText('Atari correct');
      await expect(page.getByLabel('Lecture en cours')).toContainText(
        `${index + 1} coups joués par vous`,
      );
      await expect(page.getByRole('button', { name: 'Exercice suivant' })).toHaveCount(0);
    }
  }
  await expect(page.getByRole('status')).toContainText('Réussi sans aide');
  await expect(page.getByLabel('Lire la preuve numérotée')).toContainText('25 / 25 coups');
  await expect(grid.getByRole('button', { name: /D16, blanc, coup 116/ })).toBeVisible();
  await page.getByRole('button', { name: '← Programme' }).click();
  await expect(page.getByText('1 / 972', { exact: false }).first()).toBeVisible();
});

test('tsumego de vie : deux décisions certifiées et deux yeux révélés seulement à la fin', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.getByRole('button', { name: 'Entrer au dojo' }).click();
  await page.getByRole('button', { name: 'Entrer dans l’école' }).click();
  await page.getByRole('button', { name: 'Programme complet' }).click();
  await page.getByRole('button', { name: 'Travailler : Tsumego : vivre en deux coups' }).click();
  await expect(page.getByRole('heading', { name: /Formez deux yeux sûrs/ })).toBeVisible();
  const coordinate = page.getByLabel('Jouez sur le goban ou saisissez une coordonnée');
  await coordinate.fill('Q13');
  await page.getByRole('button', { name: 'Proposer' }).click();
  await expect(
    page.getByRole('heading', { name: 'Formez maintenant deux yeux sûrs.' }),
  ).toBeVisible();
  await expect(page.getByRole('status')).toContainText('Défense en Q9');
  await expect(page.getByRole('button', { name: 'Exercice suivant' })).toHaveCount(0);
  await expect(page.locator('.school-solution-point')).toHaveCount(0);
  await coordinate.fill('R10');
  await page.getByRole('button', { name: 'Proposer' }).click();
  await expect(page.getByRole('status')).toContainText('Réussi sans aide');
  await expect(page.getByText(/Deux yeux sûrs en/)).toBeVisible();
  await expect(page.locator('.school-solution-point')).toHaveCount(2);
  await page.getByRole('button', { name: '← Programme' }).click();
  await expect(page.getByText('1 / 972', { exact: false }).first()).toBeVisible();
});

test('yose : choisir entre trois secteurs réels et comparer les estimations KataGo', async ({
  page,
}) => {
  test.slow();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.getByRole('button', { name: 'Entrer au dojo' }).click();
  await page.getByRole('button', { name: 'Entrer dans l’école' }).click();
  await page.getByRole('button', { name: 'Programme complet' }).click();
  await page.getByRole('button', { name: 'Travailler : Choisir le prochain coup de yose' }).click();
  await expect(
    page.getByRole('heading', { name: /Quel secteur de yose traiter en premier/ }),
  ).toBeVisible();
  await page.getByLabel('Autre coup à comparer').fill('T3');
  await page.getByRole('button', { name: 'Comparer avec KataGo' }).click();
  const comparison = page.getByRole('table', { name: 'Comparaison stratégique KataGo' });
  await expect(comparison).toBeVisible({ timeout: 90_000 });
  await expect(comparison.getByRole('row', { name: /T3 · Vous · Kifu/ })).toBeVisible();
  await expect(comparison.getByRole('row', { name: /H5/ })).toBeVisible();
  await expect(comparison.getByRole('row', { name: /C5/ })).toBeVisible();
  await expect(page.getByText(/Le coup historique T3 capture 1 pierre/)).toBeVisible();
});
