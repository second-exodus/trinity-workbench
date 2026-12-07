# Selector Patterns

How to pick Playwright selectors that survive redesigns and refactorings.

> A general-purpose template: `trinity-install` places it in `trinity-brain/conventions/`.

## Which selector to use — in this order

| # | Selector | Use it because / when |
|---|----------|-----------------------|
| 1 | `getByRole` | it targets meaning and accessibility, so it rarely breaks |
| 2 | `getByLabel` | the element is a form field with a label |
| 3 | `getByPlaceholder` | an input has no label, only a placeholder |
| 4 | `getByText` | the text is static and not translated on the fly |
| 5 | `getByTestId` | the developers keep `data-testid` attributes up to date |
| 6 | `locator(CSS)` | nothing above works — add a comment saying why |

## Typical good selectors

```typescript
// buttons — exact name, or a pattern for variants
page.getByRole('button', { name: 'Apply' })
page.getByRole('button', { name: /apply|confirm/i })

// links and navigation
page.getByRole('link', { name: 'Open orders' })
page.getByRole('navigation')                  // the main navigation
page.getByRole('menuitem', { name: 'Account' })

// form fields with a label, inputs that only have a placeholder
page.getByLabel('Phone number')
page.getByLabel(/phone/i)
page.getByPlaceholder('+49 …')

// headings and fixed text
page.getByRole('heading', { name: 'Orders' })
page.getByText('Changes stored')

// table rows, checkboxes, radio buttons
page.getByRole('row', { name: 'Jane Roe' })
page.getByRole('checkbox', { name: 'Send newsletter' })
page.getByRole('radio', { name: 'Yearly' })

// dialogs and alerts
page.getByRole('dialog')
page.getByRole('alert')
```

## Selectors to avoid — and what to write instead

| Avoid | Why it breaks | Write instead |
|-------|---------------|---------------|
| `page.locator('#btn_8812_apply')` | generated IDs change with each refactoring | `page.getByRole('button', { name: 'Apply' })` |
| `page.locator('.btn.btn-primary.wide')` | class names change with each redesign | `page.getByRole('button', { name: 'Send' })` |
| `page.locator('//section[@id="main"]/button[3]')` | XPath is hard to read and brittle | `page.getByRole('button', { name: 'Next' })` |
| `page.locator('button').nth(2)` | depends on the order of elements | `page.getByRole('button', { name: 'Remove' })` |

## When several elements match

Narrow the search down: first find the container (for example the table row), then look inside it,
or filter a list of matches by text.

```typescript
const order = page.getByRole('row', { name: 'Jane Roe' });
await order.getByRole('button', { name: 'Edit' }).click();

await page
  .getByRole('button', { name: 'Remove' })
  .filter({ hasText: 'Sample entry' })
  .click();
```

## Waiting — `waitForTimeout` is forbidden

Always wait for something that can be observed, never for a fixed amount of time.

```typescript
// an element appears
await expect(page.getByRole('alert'), 'a message shows up').toBeVisible();

// a control reaches a state
await expect(page.getByRole('button', { name: 'Apply' })).toBeEnabled();

// the URL changes
await page.waitForURL('/orders');

// a request has been answered
await page.waitForResponse(r => r.url().includes('/api/orders'));

// NOT like this:
// await page.waitForTimeout(3000);
```
