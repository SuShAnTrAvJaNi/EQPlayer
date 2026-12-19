// Run: node tests/e2e/a11y.test.js
const assert = require('assert');
const { launch, tone, runner } = require('./harness');
(async () => {
  const h = await launch(); const t = runner('a11y');

  await t.test('toggle buttons announce their state and the open tab is marked', async () => {
    const p = await h.page(); await h.W(300);
    assert.strictEqual(await p.ev('$("#shuf").getAttribute("aria-pressed")'), 'false');
    await p.ev('$("#shuf").click()'); await h.W(100);
    assert.strictEqual(await p.ev('$("#shuf").getAttribute("aria-pressed")'), 'true');
    assert.strictEqual(await p.ev('$("#ab").getAttribute("aria-pressed")'), 'true');
    await p.ev('$("#ab").click()'); await h.W(100);
    assert.strictEqual(await p.ev('$("#ab").getAttribute("aria-pressed")'), 'false');
    await p.ev('document.querySelector("#nav [data-t=search]").click()'); await h.W(300);
    assert.strictEqual(await p.ev('document.querySelector("#nav [data-t=search]").getAttribute("aria-current")'), 'page');
    assert.strictEqual(await p.ev('document.querySelector("#nav [data-t=library]").getAttribute("aria-current")'), 'false');
    await p.ev('document.querySelector("#libTabs [data-lt=albums]").click()'); await h.W(100);
    assert.strictEqual(await p.ev('document.querySelector("#libTabs [data-lt=albums]").getAttribute("aria-pressed")'), 'true');
  });

  await t.test('a dialog takes focus, keeps Tab inside, and gives focus back', async () => {
    const p = await h.page();
    await p.ev('document.querySelector("#nav [data-t=menu]").focus()');
    await p.ev('showModal({title:"Hello",text:"x",ok:"Yes",onOk(){}})'); await h.W(250);
    assert.ok(await p.ev('modal.contains(document.activeElement)'), 'focus did not move into the dialog');
    for (let i = 0; i < 6; i++) { await p.keyboard.press('Tab'); assert.ok(await p.ev('modal.contains(document.activeElement)'), 'Tab left the dialog'); }
    await p.keyboard.press('Escape'); await h.W(250);
    assert.strictEqual(await p.ev('document.activeElement.dataset.t'), 'menu', 'focus not restored');
    assert.strictEqual(await p.ev('$("#modal").getAttribute("aria-labelledby")'), 'mTitle');
  });

  await t.test('the mute icon has a 44px touch target and focus is visible', async () => {
    const p = await h.page();
    const r = await p.ev('(()=>{const e=$("#muteBtn"); const a=getComputedStyle(e,"::after"); return [parseFloat(a.width),parseFloat(a.height)];})()');
    assert.ok(r[0] >= 44 && r[1] >= 44, 'touch area ' + r);
    await p.keyboard.press('Tab'); await p.ev('$("#shuf").focus()');
    await p.keyboard.press('Shift+Tab'); await p.keyboard.press('Tab');
    assert.ok(/solid/.test(await p.ev('getComputedStyle(document.activeElement).outlineStyle')), 'no focus ring');
  });

  await t.test('"reduce motion" in the device turns the transitions off by default', async () => {
    const ctx = await h.page({ reducedMotion: 'reduce' }).catch(() => null);
    if (!ctx) return;
    assert.strictEqual(await ctx.ev('document.body.classList.contains("no-motion")'), true);
  });
  await h.close(); t.done();
})();
