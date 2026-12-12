// Run with node --test tests/wheel.test.cjs and Playwright's Chromium available.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { pathToFileURL } = require('node:url');
const { resolve } = require('node:path');
const { chromium } = require('playwright');

async function openWheel(t, reducedMotion = 'no-preference') {
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const context = await browser.newContext({ reducedMotion, viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    await page.addInitScript(() => { Math.random = () => 0.5; });
    await page.goto(pathToFileURL(resolve(__dirname, '../index.html')).href);
    await page.fill('#rangeMax', '4');
    await page.press('#rangeMax', 'Enter');
    return page;
}

function sliceColor(wheel, heightFraction) {
    return wheel.evaluate((el, fraction) => {
        const pixel = el.getContext('2d').getImageData(el.width / 2, el.height * fraction, 1, 1);
        return Array.from(pixel.data);
    }, heightFraction);
}

test('cancelling the animation settles the original draw and restores keyboard access', async t => {
    const page = await openWheel(t);
    const wheel = page.locator('#wheel');
    const thirdColor = await sliceColor(wheel, 0.9);
    await page.press('#spinButton', 'Enter');
    assert.equal(await page.isDisabled('#rangeMax'), true);
    await wheel.evaluate(async el => {
        const [animation] = el.getAnimations();
        await animation.ready;
        animation.cancel();
        await new Promise(requestAnimationFrame);
    });
    assert.equal(await page.textContent('#result'), 'Selected: 3');
    assert.deepEqual(await sliceColor(wheel, 0.1), thirdColor);
    assert.equal(await page.isEnabled('#rangeMax'), true);
    assert.equal(await page.locator('#spinButton:focus').count(), 1);
});

test('a pending spin cannot announce an old winner after the choices change', async t => {
    const page = await openWheel(t);
    await page.press('#spinButton', 'Enter');
    await page.locator('#optionsList input').nth(2).evaluate(input => {
        input.value = 'Updated';
        input.dispatchEvent(new Event('change'));
    });
    await page.locator('#spinButton:enabled').waitFor();
    assert.equal(await page.textContent('#result'), 'Ready when you are');
    assert.match(await page.getAttribute('#wheel', 'aria-label'), /Updated/);
});

test('editing a drawn wheel resets the pointer and clearing leaves the prompt upright', async t => {
    const page = await openWheel(t, 'reduce');
    const wheel = page.locator('#wheel');
    const firstColor = await sliceColor(wheel, 0.1);
    await page.press('#spinButton', 'Space');
    await page.getByText('Selected: 3').waitFor();
    await page.locator('#optionsList input').nth(2).fill('Updated');
    await page.keyboard.press('Tab');
    assert.equal(await page.textContent('#result'), 'Ready when you are');
    assert.deepEqual(await sliceColor(wheel, 0.1), firstColor);
    await page.press('#spinButton', 'Enter');
    await page.getByText('Selected: Updated').waitFor();
    page.once('dialog', dialog => dialog.accept());
    await page.click('#clearButton');
    assert.equal(await wheel.evaluate(el => new DOMMatrix(getComputedStyle(el).transform).isIdentity), true);
});

test('reduced motion presents the full winning choice immediately at mobile width', async t => {
    const page = await openWheel(t, 'reduce');
    const winner = 'W'.repeat(60);
    await page.locator('#optionsList input').nth(2).fill(winner);
    const result = await page.locator('#spinButton').evaluate(button => {
        button.focus();
        button.click();
        return document.getElementById('result').textContent;
    });
    assert.equal(result, 'Selected: ' + winner);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
});

test('Quick numbers preserves custom choices and the last draw until confirmed', async t => {
    const page = await openWheel(t, 'reduce');
    const inputs = page.locator('#optionsList input');
    await inputs.nth(2).fill('03');
    await page.press('#spinButton', 'Enter');
    await page.fill('#rangeMax', '2');
    page.once('dialog', dialog => dialog.dismiss());
    await page.press('#rangeMax', 'Enter');
    assert.equal(await page.textContent('#result'), 'Selected: 03');
    assert.equal(await inputs.count(), 4);
    await page.reload();
    assert.equal(await inputs.nth(2).inputValue(), '03');

    await page.fill('#rangeMax', '2');
    page.once('dialog', dialog => dialog.accept());
    await page.click('#rangeForm button');
    await page.reload();
    assert.deepEqual(await inputs.evaluateAll(rows => rows.map(row => row.value)), ['1', '2']);
});

test('Quick numbers resizes a range directly but protects choices saved in another tab', async t => {
    const page = await openWheel(t);
    await page.fill('#rangeMax', '3');
    await page.click('#rangeForm button');
    assert.equal(await page.textContent('#choiceCount'), '3 choices');

    const other = await page.context().newPage();
    await other.goto(page.url());
    await other.fill('#optionInput', 'Oslo');
    await other.press('#optionInput', 'Enter');
    await page.fill('#rangeMax', '5');
    page.once('dialog', dialog => dialog.dismiss());
    await page.click('#rangeForm button');
    assert.equal(await page.textContent('#choiceCount'), '3 choices');
    await page.reload();
    assert.equal(await page.locator('#optionsList input').last().inputValue(), 'Oslo');
});

async function importOverCustomChoices(page, text, replace, whileOpen) {
    const prompt = page.waitForEvent('dialog');
    const press = page.press('#importButton', 'Enter');
    const input = await prompt;
    if (whileOpen) {
        await whileOpen();
    }
    const confirmation = page.waitForEvent('dialog');
    await input.accept(text);
    const dialog = await confirmation;
    assert.equal(dialog.type(), 'confirm');
    await (replace ? dialog.accept() : dialog.dismiss());
    await press;
}

test('Import restores an export exactly and preserves the draw and saved choices until confirmed', async t => {
    const page = await openWheel(t, 'reduce');
    const inputs = page.locator('#optionsList input');
    const original = ['1', '2', 'Lima, Peru', 'Žofie "Z" \\ [Blue]'];
    await inputs.nth(2).fill(original[2]);
    await inputs.nth(3).fill(original[3]);
    const prompt = page.waitForEvent('dialog');
    const press = page.press('#exportButton', 'Enter');
    const dialog = await prompt;
    const exported = dialog.defaultValue();
    await dialog.dismiss();
    await press;
    assert.deepEqual(JSON.parse(exported), original);

    await inputs.nth(2).fill('Oslo');
    await page.press('#spinButton', 'Enter');

    await importOverCustomChoices(page, exported, false);
    assert.equal(await page.textContent('#result'), 'Selected: Oslo');
    assert.equal(await page.locator('#importButton:focus').count(), 1);
    await page.reload();
    assert.equal(await inputs.nth(2).inputValue(), 'Oslo');

    await importOverCustomChoices(page, exported, true);
    await page.reload();
    assert.deepEqual(await inputs.evaluateAll(rows => rows.map(row => row.value)), original);
});

test('Import accepts bracketed names, commas and pasted lines as plain text', async t => {
    const page = await openWheel(t);
    const inputs = page.locator('#optionsList input');
    await inputs.first().fill('Oslo');
    await importOverCustomChoices(page, ' [Blue] Ana, [Red] Bob\r\n\n03\rtrue, ', true);
    await page.reload();
    assert.deepEqual(await inputs.evaluateAll(rows => rows.map(row => row.value)),
        ['[Blue] Ana', '[Red] Bob', '03', 'true']);
});

test('Import checks for choices saved in another tab while the paste prompt is open', async t => {
    const page = await openWheel(t);
    const other = await page.context().newPage();
    await other.goto(page.url());
    await importOverCustomChoices(page, 'Red, Blue\nGreen', false, async () => {
        await other.fill('#optionInput', 'Oslo');
        await other.press('#optionInput', 'Enter');
    });

    assert.equal(await page.textContent('#choiceCount'), '4 choices');
    await page.reload();
    assert.equal(await page.locator('#optionsList input').last().inputValue(), 'Oslo');
});

test('Import rejects damaged exports and non-string choices before offering replacement', async t => {
    const page = await openWheel(t);
    const inputs = page.locator('#optionsList input');
    await inputs.first().fill('Oslo');
    await page.keyboard.press('Tab');
    const other = await page.context().newPage();
    await other.goto(page.url());
    await other.fill('#optionInput', 'Prague');
    await other.press('#optionInput', 'Enter');
    const current = ['Oslo', '2', '3', '4'];
    const saved = [...current, 'Prague'];

    await page.clock.install({ time: 0 });
    await page.clock.pauseAt(10000);
    for (const text of [
        '["Lima, Peru","Tokyo"',
        '[',
        '  [\n  "Lima",\n  "Tokyo",\n]',
        '["Lima","bad\\escape"]',
        '["Lima","Tokyo"] extra',
        '["Lima", 2]',
        '[null, "Tokyo"]',
        '[["Lima"], "Tokyo"]',
    ]) {
        const dialogs = [];
        const accept = dialog => {
            dialogs.push(dialog.type());
            return dialog.type() === 'prompt' ? dialog.accept(text) : dialog.accept();
        };
        page.on('dialog', accept);
        await page.press('#importButton', 'Enter');
        await page.clock.runFor(1);
        page.off('dialog', accept);
        assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('wheelOptions'))), saved, text);
        assert.deepEqual(await inputs.evaluateAll(rows => rows.map(row => row.value)), current, text);
        assert.deepEqual(dialogs, ['prompt'], text);
        assert.match(await page.getByRole('alert').textContent(), /complete export/, text);
    }
    await page.reload();
    assert.deepEqual(await inputs.evaluateAll(rows => rows.map(row => row.value)), saved);
});

test('Import keeps the error and retry button in view without replacing the last draw', async t => {
    const page = await openWheel(t, 'reduce');
    await page.fill('#rangeMax', '12');
    await page.press('#rangeMax', 'Enter');
    const inputs = page.locator('#optionsList input');
    await inputs.nth(6).fill('Oslo');
    await page.press('#spinButton', 'Enter');

    const button = page.getByRole('button', { name: 'Import' });
    const error = page.getByRole('alert');
    await button.evaluate(el => el.scrollIntoView({ block: 'end' }));
    page.once('dialog', dialog => dialog.accept('Red,'.repeat(101)));
    await button.click();
    assert.equal(await error.isVisible(), true);
    assert.match(await error.textContent(), /100/);
    for (const element of [button, error]) {
        assert.ok(await element.evaluate(el => {
            const rect = el.getBoundingClientRect();
            return rect.top >= 0 && rect.bottom <= innerHeight;
        }));
    }

    page.once('dialog', dialog => dialog.accept(' , '));
    await page.keyboard.press('Enter');
    assert.match(await error.textContent(), /at least one choice/);
    assert.equal(await page.locator('#importButton:focus').count(), 1);
    assert.equal(await page.textContent('#result'), 'Selected: Oslo');
    assert.equal(await inputs.nth(6).inputValue(), 'Oslo');

    await importOverCustomChoices(page, 'Red, Blue', true);
    assert.equal(await error.textContent(), '');
    assert.deepEqual(await inputs.evaluateAll(rows => rows.map(row => row.value)), ['Red', 'Blue']);
});

test('a late import cannot replace a newer spin, list or unfinished edit', async t => {
    const page = await openWheel(t, 'reduce');
    await page.clock.install({ time: 0 });
    await page.clock.pauseAt(10000);
    page.on('dialog', dialog => dialog.accept('Red, Blue'));

    await page.press('#importButton', 'Enter');
    await page.press('#spinButton', 'Enter');
    await page.clock.runFor(1);
    assert.equal(await page.textContent('#result'), 'Selected: 3');

    await page.press('#importButton', 'Enter');
    await page.fill('#rangeMax', '5');
    await page.press('#rangeMax', 'Enter');
    await page.clock.runFor(1);
    assert.equal(await page.textContent('#choiceCount'), '5 choices');

    await page.press('#importButton', 'Enter');
    const first = page.locator('#optionsList input').first();
    await first.fill('Edited');
    await page.clock.runFor(1);
    assert.equal(await first.inputValue(), 'Edited');
    await page.keyboard.press('Tab');
    await page.reload();
    assert.equal(await page.textContent('#choiceCount'), '5 choices');
    assert.equal(await first.inputValue(), 'Edited');
});
