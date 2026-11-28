import { test, expect } from '@playwright/test';

test('un débutant accède au cursus directement et reste sur la compétence en cours', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.getByRole('button', { name: 'Apprendre le go', exact: true }).click();
  const nav = page.getByRole('navigation', { name: 'Navigation de l’école' });
  const session = page.getByRole('region', { name: 'Compter les libertés' });
  await expect(nav.getByRole('button', { name: 'Mon parcours' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(session).toContainText('Étape 1 sur 9');
  await expect(session).toContainText('0 / 12');
  await expect(page.getByRole('button', { name: /^Travailler :/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Jouer une partie complète' })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await session.getByRole('button', { name: 'Commencer ma séance' }).click();
  await expect(page.getByRole('heading', { name: /pierre en E4/ })).toBeVisible();
  await page.getByRole('button', { name: '4', exact: true }).click();
  await page.getByRole('button', { name: 'Exercice suivant' }).click();
  await expect(page.getByRole('heading', { name: /pierre en P14/ })).toBeVisible();
  await page.getByRole('button', { name: '← Programme' }).click();
  await expect(session).toContainText('1 / 12');
  await nav.getByRole('button', { name: 'Programme complet' }).click();
  await expect(
    page.getByRole('button', { name: 'Travailler : Compter les libertés' }),
  ).toBeVisible();
  await expect(session).toHaveCount(0);
  await nav.getByRole('button', { name: 'Ateliers libres' }).click();
  await expect(page.getByRole('button', { name: 'Jouer une partie complète' })).toBeVisible();
});

test('une révision avancée ne détourne pas un débutant de sa compétence en cours', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.setFixedTime(new Date(2026, 10, 28, 12));
  await page.goto('/');
  await page.getByRole('button', { name: 'Apprendre le go', exact: true }).click();
  await page.getByRole('button', { name: 'Programme complet' }).click();
  await page.getByRole('button', { name: 'Travailler : Reconnaître deux yeux' }).click();
  await page.getByRole('button', { name: 'Non démontré' }).click();
  await expect(page.getByRole('status')).toContainText('Réussi sans aide');
  await page.getByRole('button', { name: '← Programme' }).click();
  // Advance the day and remount School without clearing the visitor session.
  await page.clock.setFixedTime(new Date(2026, 10, 29, 12));
  await page.getByRole('button', { name: 'Retour au dojo' }).click();
  await page.getByRole('button', { name: 'Entrer dans l’école' }).click();
  await expect(page.getByRole('region', { name: 'Révisions hors parcours' })).toBeVisible();
  await page.getByRole('button', { name: 'Reprendre une révision hors parcours' }).click();
  await expect(page.getByRole('button', { name: 'Non démontré' })).toBeVisible();
  await page.getByRole('button', { name: '← Programme' }).click();
  const current = page.getByRole('region', { name: 'Compter les libertés' });
  await expect(current).toContainText('Étape 1 sur 9');
  await current.getByRole('button', { name: 'Commencer ma séance' }).click();
  await expect(page.getByRole('heading', { name: /pierre en E4/ })).toBeVisible();
});
