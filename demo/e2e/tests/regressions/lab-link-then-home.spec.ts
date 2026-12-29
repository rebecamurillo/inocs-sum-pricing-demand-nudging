import { expect, test } from '../../support/fixtures';

// A page opened on a Lab link (a bookmark, a reload in the Lab) went blank at "← Home", at Back
// and at a typed `#/`: the Lab read a new route object at every render once the hash had left it,
// and its shell rendered without end ("Too many re-renders") before the app could unmount it.
const H1 =
  'Bike prices per trip: research on bringing more travellers to bike and public transport.';

test('Lab · a page opened on a Lab link shows Home at "← Home", at a typed #/ and at Back, and the Lab again', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));

  await page.goto('/#/lab');
  await expect(page.getByText('Dynamic pricing · Lab')).toBeVisible();
  await page.getByRole('link', { name: '← Home' }).click();
  await expect(page).toHaveURL(/#\/$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(H1);

  // Back to the Lab, then the hash typed in the address bar.
  await page.goBack();
  await expect(page).toHaveURL(/#\/lab$/);
  await expect(page.getByText('Dynamic pricing · Lab')).toBeVisible();
  await page.goto('/#/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(H1);

  // The same page loaded again on the Lab link, left with Back's opposite: a typed Play link.
  await page.goto('/#/lab');
  await page.reload();
  await expect(page.getByText('Dynamic pricing · Lab')).toBeVisible();
  await page.goto('/#/play');
  await expect(page.getByText('Play · Prices per trip')).toBeVisible();
  await page.goto('/#/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(H1);

  expect(errors).toEqual([]);
});
