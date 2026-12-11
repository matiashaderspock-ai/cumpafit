/* Disposable contexts and synthetic workouts only. Run against a local checkout. */
const { chromium, devices } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const base = process.env.CUMPAFIT_URL || 'http://127.0.0.1:4173/';
const output = process.env.REVIEW_SCREENSHOTS || '/tmp/cumpafit-review';
fs.mkdirSync(output, { recursive: true });

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] });
  try {
    // Permanent catalog deletion never destroys existing workout records.
    const deleteContext = await browser.newContext({ ...devices['iPhone 13'], locale: 'es-BO' });
    const deletion = await deleteContext.newPage();
    await deletion.goto(new URL('?demo=1', base).href);
    await deletion.locator('[data-action="toggle-weight-unit"]').waitFor();
    const deleteId = await deletion.evaluate(() => ensureSession().selected[0]);
    const originalSessions = await deletion.evaluate(() => JSON.stringify(state.sessions));
    await deletion.evaluate(id => openExerciseForm(id), deleteId);
    await deletion.getByRole('button', { name: 'Delete forever', exact: true }).scrollIntoViewIfNeeded();
    await deletion.screenshot({ path: `${output}/delete-exercise-confirmation-entry.png`, fullPage: true });
    deletion.once('dialog', dialog => dialog.dismiss());
    await deletion.getByRole('button', { name: 'Delete forever', exact: true }).click();
    assert.equal(await deletion.evaluate(id => state.exercises.some(ex => ex.id === id), deleteId), true);
    deletion.once('dialog', async dialog => {
      assert.match(dialog.message(), /Existing sessions and records/);
      await dialog.accept();
    });
    await deletion.getByRole('button', { name: 'Delete forever', exact: true }).click();
    await deletion.waitForFunction(id => !state.exercises.some(ex => ex.id === id), deleteId);
    await deletion.evaluate(() => persistNow());
    assert.equal(await deletion.evaluate(() => JSON.stringify(state.sessions)), originalSessions);
    await deletion.reload();
    await deletion.locator('[data-action="toggle-weight-unit"]').waitFor();
    assert.equal(await deletion.evaluate(id => state.exercises.some(ex => ex.id === id), deleteId), false);
    assert.equal(await deletion.evaluate(() => JSON.stringify(state.sessions)), originalSessions);
    assert.equal(await deletion.evaluate(id => state.routines.some(r => r.exerciseIds.includes(id)), deleteId), false);
    assert.equal(await deletion.evaluate(id => Boolean(getExercise(id)?.name), deleteId), true);
    await deletion.evaluate(() => { state = validateBackup(JSON.parse(JSON.stringify(state))); mergeStarterExercises(state); });
    assert.equal(await deletion.evaluate(id => state.exercises.some(ex => ex.id === id), deleteId), false);
    await deleteContext.close();

    // Unit changes are preferences, never migrations of recorded kilogram loads.
    const unitContext = await browser.newContext({ ...devices['iPhone 13'], locale: 'es-BO' });
    const units = await unitContext.newPage();
    await units.goto(new URL('?demo=1', base).href);
    await units.locator('[data-action="toggle-weight-unit"]').waitFor();
    const toggle = units.locator('[data-action="toggle-weight-unit"]');
    assert.equal(await toggle.textContent(), 'kg↔');
    assert.match(await toggle.getAttribute('aria-label'), /kg.*Switch to lb/);
    const touchBox = await toggle.boundingBox();
    assert.ok(touchBox.width >= 44 && touchBox.height >= 44, 'Unit toggle keeps a 44px touch target');
    assert.equal(await toggle.evaluate(e => getComputedStyle(e).backgroundColor), 'rgba(0, 0, 0, 0)');
    await units.screenshot({ path: `${output}/weight-unit-subtle-kg.png` });
    const beforeUnits = await units.evaluate(() => JSON.stringify(state.sessions));
    const unitId = await units.locator('[data-action="toggle-weight-unit"]').getAttribute('data-id');
    await units.locator('[data-action="toggle-weight-unit"]').click();
    assert.equal(await units.evaluate(id => getExercise(id).weightUnit, unitId), 'lb');
    assert.equal(await toggle.textContent(), 'lb↔');
    assert.match(await toggle.getAttribute('aria-label'), /lb.*Switch to kg/);
    await units.screenshot({ path: `${output}/weight-unit-subtle-lb.png` });
    await toggle.press('Enter');
    assert.equal(await toggle.textContent(), 'kg↔');
    await toggle.press('Space');
    assert.equal(await toggle.textContent(), 'lb↔');
    assert.equal(await units.evaluate(() => JSON.stringify(state.sessions)), beforeUnits);
    const weightInput = units.locator('[data-set-field="kg"]').first();
    await weightInput.fill('100');
    assert.equal(await units.evaluate(id => ensureSession().sets[id][0].kg, unitId), '45.359237');
    await units.evaluate(() => persistNow());
    await units.reload();
    await units.locator('[data-action="toggle-weight-unit"]').waitFor();
    assert.equal(await units.locator('[data-set-field="kg"]').first().inputValue(), '100');
    assert.match(await units.locator('[data-set-field="kg"]').first().getAttribute('aria-label'), /lb/);
    await units.locator('[data-action="toggle-weight-unit"]').click();
    assert.equal(await units.locator('[data-set-field="kg"]').first().inputValue(), '45.359237');
    for (const width of [320, 390, 768, 1280]) {
      await units.setViewportSize({ width, height: 844 });
      assert.ok(await units.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `Unit controls fit ${width}px`);
      const headingBoxes = await units.locator('.set-header').first().evaluate(element => {
        const series = element.children[0].getBoundingClientRect();
        const weight = element.children[1].getBoundingClientRect();
        const label = document.createRange();
        label.selectNodeContents(element.children[1].firstChild);
        const labelBox = label.getBoundingClientRect();
        const toggle = element.querySelector('.weight-unit-toggle').getBoundingClientRect();
        const reps = element.children[2].getBoundingClientRect();
        return { gap: weight.left - series.right, seriesWidth: series.width,
          headerHeight: element.getBoundingClientRect().height,
          sameLine: Math.abs((labelBox.top + labelBox.height / 2) - (toggle.top + toggle.height / 2)) < 2,
          noOverlap: labelBox.right <= toggle.left + 1 && toggle.right <= reps.left,
          touchWidth: toggle.width, touchHeight: toggle.height };
      });
      assert.ok(headingBoxes.gap >= 4 && headingBoxes.seriesWidth >= 34, 'Series and weight headings have distinct columns');
      assert.ok(headingBoxes.sameLine && headingBoxes.noOverlap, 'Weight and unit share one line without covering adjacent headings');
      assert.ok(headingBoxes.headerHeight <= 44 && headingBoxes.touchWidth >= 44 && headingBoxes.touchHeight >= 44, 'Single-row header retains 44px touch target');
      await units.screenshot({ path: `${output}/weight-inline-${width}.png` });
    }
    await units.setViewportSize({ width: 390, height: 844 });
    await units.screenshot({ path: `${output}/weight-unit-mobile.png` });
    await unitContext.close();
    const spanishContext = await browser.newContext({ ...devices['iPhone 13'], locale: 'es-BO' });
    const spanish = await spanishContext.newPage();
    await spanish.goto(base);
    await spanish.waitForFunction(() => Boolean(state));
    await spanish.evaluate(() => { state = createDemoState(); resetExpandedExercises(ensureSession().selected[0]); render(); });
    await spanish.locator('[data-action="toggle-weight-unit"]').waitFor();
    for (const width of [320, 390]) {
      await spanish.setViewportSize({ width, height: 844 });
      assert.ok(await spanish.locator('.set-header').first().evaluate(header => {
        const heading = header.querySelector('.weight-heading');
        const range = document.createRange();
        range.selectNodeContents(heading.firstChild);
        const label = range.getBoundingClientRect();
        const button = heading.querySelector('button').getBoundingClientRect();
        const series = header.children[0].getBoundingClientRect();
        const reps = header.children[2].getBoundingClientRect();
        return heading.firstChild.textContent === 'Peso' && header.getBoundingClientRect().height <= 44 &&
          Math.abs(label.top + label.height / 2 - button.top - button.height / 2) < 2 &&
          series.right < label.left && label.right <= button.left + 1 && button.right <= reps.left &&
          button.width >= 44 && button.height >= 44;
      }), 'Spanish Peso and unit share one compact line without overlapping Serie or Reps');
      await spanish.screenshot({ path: `${output}/weight-inline-spanish-${width}.png` });
    }
    await spanishContext.close();
    const context = await browser.newContext({ ...devices['iPhone 13'], locale: 'es-BO', reducedMotion: 'reduce' });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(new URL('?demo=1', base).href);
    await page.locator('.session-list').waitFor();
    // Multiple exercise panels must be independently expandable without editing workout data.
    const firstPanel = page.locator('.session-card [data-action="expand"]').nth(0);
    const secondPanel = page.locator('.session-card [data-action="expand"]').nth(1);
    const beforeExpansion = await page.evaluate(() => JSON.stringify(state.sessions));
    assert.equal(await firstPanel.getAttribute('aria-expanded'), 'true');
    assert.equal(await secondPanel.getAttribute('aria-expanded'), 'false');
    await secondPanel.click();
    assert.equal(await firstPanel.getAttribute('aria-expanded'), 'true', 'Expanding a second exercise keeps the first open');
    assert.equal(await secondPanel.getAttribute('aria-expanded'), 'true');
    assert.equal(await page.locator('.session-card .sets-panel').count(), 2);
    await firstPanel.click();
    assert.equal(await firstPanel.getAttribute('aria-expanded'), 'false');
    assert.equal(await secondPanel.getAttribute('aria-expanded'), 'true', 'Collapsing one exercise leaves the other open');
    await firstPanel.click();
    await secondPanel.click();
    assert.equal(await firstPanel.getAttribute('aria-expanded'), 'true');
    assert.equal(await secondPanel.getAttribute('aria-expanded'), 'false');
    assert.equal(await page.evaluate(() => JSON.stringify(state.sessions)), beforeExpansion, 'Expansion does not modify the workout');
    for (const width of [320, 390, 768, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      for (const tab of ['today', 'catalog', 'routines', 'history']) {
        await page.locator(`[data-tab="${tab}"]`).click();
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${tab} fits ${width}px`);
      }
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('[data-tab="routines"]').click();
    const backgroundTabs = await page.locator('[data-tab]').all();
    assert.ok(backgroundTabs.length > 0, 'Background navigation controls exist');
    for (const tab of backgroundTabs) {
      await tab.focus();
      assert.ok(await tab.evaluate(e => e === document.activeElement), 'Navigation controls can receive focus before the modal opens');
    }
    await page.locator('[data-action="new-routine"]').click();
    assert.equal(await page.locator('#overlay').evaluate(e => e.open && e.matches(':modal')), true);
    await page.locator('#routine-name').press('Shift+Tab');
    const backwardsFocus = await page.evaluate(() => ({
      tag: document.activeElement.tagName, id: document.activeElement.id,
      documentFocused: document.hasFocus(),
      inDialog: document.querySelector('#overlay').contains(document.activeElement),
      onBody: document.activeElement === document.body,
    }));
    console.log('Native dialog backward focus:', backwardsFocus);
    await page.screenshot({ path: `${output}/routine-keyboard.png` });
    // Native dialogs may move focus to browser chrome, represented by BODY.
    // The regression is reaching a background app control, such as History.
    assert.ok(backwardsFocus.inDialog || backwardsFocus.onBody, 'Shift+Tab must not focus background app controls');
    await page.keyboard.press('Shift+Tab');
    assert.ok(await page.evaluate(() => document.querySelector('#overlay').contains(document.activeElement) || document.activeElement === document.body), 'Backward focus stays outside background controls');
    for (const tab of backgroundTabs) {
      await tab.focus();
      assert.ok(await tab.evaluate(e => e !== document.activeElement), 'Background navigation controls cannot receive focus while the modal is open');
    }
    await page.locator('#routine-name').fill('Review routine');
    await page.locator('[data-routine-ex]').first().check();
    await page.screenshot({ path: `${output}/routine-mobile.png` });
    await page.getByRole('button', { name: 'Save routine', exact: true }).click();
    await page.locator('#overlay').waitFor({ state: 'hidden' });
    // The native dialog close event restores focus asynchronously after hiding.
    await page.waitForFunction(() => document.querySelector('[data-action="new-routine"]') === document.activeElement);
    assert.ok(await page.locator('[data-action="new-routine"]').evaluate(e => e === document.activeElement), 'Save restores the re-rendered trigger');
    await page.reload();
    await page.locator('[data-tab="routines"]').click();
    await page.getByRole('heading', { name: 'Review routine', exact: true }).waitFor();
    await page.locator('[data-action="new-routine"]').click();
    await page.locator('#routine-name').press('Escape');
    await page.locator('#overlay').waitFor({ state: 'hidden' });
    assert.ok(await page.locator('[data-action="new-routine"]').evaluate(e => e === document.activeElement));
    await page.locator('[data-tab="catalog"]').click();
    await page.locator('#catalog-search').fill('Hammer');
    await page.locator('[data-action="catalog-toggle"]').first().click();
    await page.locator('[data-action="return-session"]').click();
    const hammer = page.locator('.session-card').filter({ hasText: 'Dumbbell Hammer Curl' });
    if (await hammer.locator('[data-action="expand"]').getAttribute('aria-expanded') === 'false')
      await hammer.locator('[data-action="expand"]').click();
    await hammer.locator('[data-set-field="kg"]').first().fill('22,5');
    await hammer.locator('[data-set-field="reps"]').first().fill('10');
    assert.ok(await hammer.locator('[data-set-done]').first().isChecked());
    await hammer.locator('[data-action="add-drop-set"]').click();
    assert.equal(await hammer.locator('.drop-set-label').count(), 1);
    await page.screenshot({ path: `${output}/session-mobile.png` });
    await page.locator('[data-action="finish-session"]').click();
    await page.locator('.history-calendar').waitFor();
    await page.locator('.calendar-day.is-today').click();
    assert.equal(await page.locator('#sheet-content input').count(), 0, 'History remains read-only');
    await page.screenshot({ path: `${output}/history-mobile.png` });
    await context.close();

    const personal = await browser.newContext({ ...devices['iPhone 13'], locale: 'es-BO', reducedMotion: 'reduce' });
    const log = await personal.newPage();
    log.on('pageerror', error => errors.push(error.message));
    await log.goto(base);
    await log.locator('.summary-card').waitFor();
    const readState = () => log.evaluate(() => new Promise((resolve, reject) => {
      const request = indexedDB.open('cumpafit'); request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result, tx = db.transaction('data');
        tx.objectStore('data').get('main').onsuccess = e => resolve(e.target.result);
        tx.oncomplete = () => db.close();
      };
    }));
    // Create without a photo and reload: persistence must
    // keep the neutral placeholder without requesting an empty image URL.
    await log.locator('[data-tab="catalog"]').click();
    await log.locator('[data-action="new-exercise"]').click();
    assert.equal(await log.locator('#exercise-photo').getAttribute('required'), null);
    await log.locator('#exercise-name').fill('Optional Photo Press');
    await log.getByRole('button', { name: 'Guardar ejercicio', exact: true }).click();
    await log.locator('#overlay').waitFor({ state: 'hidden' });
    const imageFree = (await readState()).exercises.find(ex => ex.name === 'Optional Photo Press');
    assert.ok(imageFree);
    assert.equal(imageFree.image, undefined);
    assert.equal(imageFree.tile, null);
    await log.reload();
    assert.ok((await readState()).exercises.some(ex => ex.id === imageFree.id && !ex.image));
    await log.locator('[data-action="go-catalog"]').first().click();
    await log.locator('[data-action="catalog-toggle"]').first().click();
    await log.locator('[data-action="return-session"]').click();
    await log.locator('[data-set-field="kg"]').first().fill('25');
    await log.locator('[data-set-field="reps"]').first().fill('10');
    await log.waitForFunction(() => !document.querySelector('#toast')?.textContent.includes('No se pudo'));
    await log.locator('[data-action="finish-session"]').click();
    await log.locator('.history-calendar').waitFor();
    const before = await readState();
    await log.locator('#backup-open').click();
    const upload = async backup => {
      const choosing = log.waitForEvent('filechooser');
      await log.locator('[data-action="import"]').click();
      const chooser = await choosing;
      await chooser.setFiles({ name: 'review.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) });
    };
    await upload({ version: 1, exercises: [], sessions: [] });
    await log.getByText('El archivo no es un respaldo válido', { exact: true }).waitFor();
    assert.deepEqual(await readState(), before, 'Malformed backups cannot replace workouts');
    const id = 'custom" data-injected="true', date = Object.keys(before.sessions).at(-1);
    const replacement = { version: 1, exercises: [{ id, name: 'Imported replacement', group: 'Pecho', equipment: 'Bench' }],
      sessions: { [date]: { date, selected: [id], completed: {}, sets: { [id]: [{ id: 'set" autofocus', kg: '20', reps: '10', done: true }] } } } };
    // Abort only the replacement write, after the original workout is flushed.
    await log.evaluate(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function(value, ...args) {
        const request = put.call(this, value, ...args);
        if (value?.exercises?.[0]?.name === 'Imported replacement') this.transaction.abort();
        return request;
      };
    });
    log.once('dialog', dialog => dialog.accept());
    await upload(replacement);
    await log.getByText('No se pudo guardar el respaldo. Tus datos actuales se conservan.', { exact: true }).waitFor();
    assert.deepEqual(await readState(), before, 'An aborted transaction preserves the previous workout');
    await log.reload();
    await log.locator('[data-tab="history"]').click();
    await log.locator('#backup-open').click();
    log.once('dialog', dialog => dialog.accept());
    await upload(replacement);
    await log.getByText('Respaldo importado', { exact: true }).waitFor();
    assert.equal(await log.locator('[data-injected]').count(), 0);
    assert.equal(await log.locator('[autofocus]').count(), 0);
    assert.equal(await log.locator('[data-set-field="kg"]').first().getAttribute('data-ex'), id);
    assert.deepEqual((await readState()).sessions, replacement.sessions);
    await log.reload();
    await log.locator('.session-card').waitFor();
    assert.deepEqual((await readState()).sessions, replacement.sessions, 'Reload preserves imported history and IDs');
    await log.evaluate(() => navigator.serviceWorker.ready);
    await log.waitForFunction(() => navigator.serviceWorker.controller);
    await personal.setOffline(true);
    await log.reload();
    await log.locator('.session-card').waitFor();
    assert.deepEqual(errors, []);
    // Explicit illustration choice works for starter-derived and duplicate custom cards.
    const imageContext = await browser.newContext({ ...devices['iPhone 13'], locale: 'es-BO' });
    const images = await imageContext.newPage();
    await images.goto(base);
    await images.locator('#view > *').first().waitFor();
    for (const [id, name, target] of [
      ['press-pecho-maquina', 'Vertical Chest Press', './assets/panatta-vertical-chest-press.png'],
      ['custom-inclined', 'Super Inclined Chest Press', './assets/panatta-super-inclined-chest-press.png'],
    ]) {
      await images.evaluate(({id,name}) => {
        const ex = {id,name,group:'Pecho',equipment:'Panatta',image:'data:image/png;base64,old',panattaIllustrationApplied:true};
        state.exercises=state.exercises.filter(item=>item.id!==id);
        state.exercises.push(ex,{...ex,id:id+'-duplicate'});
        openExerciseForm(id);
      }, {id,name});
      const choice=images.locator('input[name="panattaIllustration"]');
      await choice.waitFor();
      assert.equal(await choice.isChecked(),false);
      await images.getByRole('button',{name:'Cancelar',exact:true}).click();
      assert.equal(await images.evaluate(id=>getExercise(id).image,id),'data:image/png;base64,old');
      await images.evaluate(id=>openExerciseForm(id),id);
      await choice.check();
      await images.getByRole('button',{name:'Guardar ejercicio',exact:true}).click();
      await images.waitForFunction(({id,target})=>getExercise(id).image===target,{id,target});
      assert.equal(await images.evaluate(id=>getExercise(id+'-duplicate').image,id),'data:image/png;base64,old');
      await images.reload();
      await images.locator('#view > *').first().waitFor();
      assert.equal(await images.evaluate(id=>getExercise(id).image,id),target);
    }
    await images.locator('[data-tab="catalog"]').click();
    await images.getByRole('button', { name: '+ Nuevo', exact: true }).click();
    await images.locator('#exercise-name').fill('Declined Barbell Bench Press');
    await images.locator('#exercise-group').selectOption('Pecho');
    await images.locator('#exercise-equipment').fill('Banco olímpico inclinado · Barra (5 huecos afuera)');
    await images.getByRole('button', { name: 'Guardar ejercicio', exact: true }).click();
    await images.getByRole('heading', { name: 'Declined Barbell Bench Press', exact: true }).waitFor();
    await images.reload();
    await images.locator('#view > *').first().waitFor();
    await images.locator('[data-tab="catalog"]').click();
    await images.locator('#catalog-search').fill('Declined Barbell Bench Press');
    const declineImage = images.getByRole('button', { name: 'Ver ilustración completa de Declined Barbell Bench Press' });
    assert.match(await declineImage.getByRole('img').getAttribute('src'), /\/declined-barbell-bench-press\.png$/);
    await declineImage.click();
    const declinePreview = images.getByRole('img', { name: 'Ilustración completa de Declined Barbell Bench Press' });
    await declinePreview.waitFor();
    await images.waitForFunction(() => document.querySelector('img.preview-illustration')?.naturalWidth > 0);
    assert.match(await declinePreview.getAttribute('src'), /\/declined-barbell-bench-press\.png$/);
    assert.equal(await images.evaluate(() => state.exercises.find(ex => ex.name === 'Declined Barbell Bench Press').image || ''), '');
    for (const [id, name, equipment] of [
      ['fixture-vbar', 'V - Bar Triceps Pushdown', 'Polea'],
      ['fixture-panatta-triceps', 'Triceps Machine', 'Panatta'],
    ]) {
      await images.evaluate(({id, name, equipment}) => {
        state.exercises.push({id, name, equipment, group: 'Tríceps'});
        const session = ensureSession();
        session.selected.push(id);
        session.sets[id] = [{id: id + '-set', kg: '30', reps: '10', done: true}];
      }, {id, name, equipment});
    }
    await images.evaluate(() => persistNow());
    const beforeIllustrations = await images.evaluate(() => JSON.stringify(state.sessions));
    await images.reload();
    await images.locator('.summary-card').waitFor();
    for (const [id, filename] of [
      ['fixture-vbar', 'v-bar-triceps-pushdown.jpg'],
      ['fixture-panatta-triceps', 'panatta-triceps-machine.jpg'],
    ]) {
      const thumb = images.locator(".session-main").filter({has: images.locator(`button[data-id="${id}"]`)}).locator("img.exercise-image");
      await thumb.waitFor();
      assert.ok((await thumb.getAttribute('src')).endsWith(filename));
      await thumb.evaluate(img => img.decode());
    }
    await images.locator('[data-tab="catalog"]').click();
    for (const [name, filename] of [
      ['Incline Chest-Supported Dumbbell Row', 'incline-chest-supported-dumbbell-row.jpg'],
      ['Single-Arm Seated Cable Row', 'single-arm-seated-cable-row.jpg'],
      ['V - Bar Triceps Pushdown', 'v-bar-triceps-pushdown.jpg'],
      ['Rowing Machine Circular', 'panatta-rowing-machine-circular.jpg'],
      ['Dips Press', 'panatta-dips-press.jpg'],
      ['Triceps Machine', 'panatta-triceps-machine.jpg'],
    ]) {
      await images.locator('#catalog-search').fill(name);
      const button = images.getByRole('button', {name: 'Ver ilustración completa de ' + name, exact: true});
      assert.ok((await button.getByRole('img').getAttribute('src')).endsWith(filename));
      await button.click();
      await images.locator('img.preview-illustration').evaluate(img => img.decode());
      await images.getByRole('button', {name: 'Cerrar ilustración', exact: true}).click();
    }
    assert.equal(await images.evaluate(() => JSON.stringify(state.sessions)), beforeIllustrations);
    await imageContext.close();
    console.log('PASS: responsive navigation, native modal containment and focus recovery, routine persistence, auto-completion, drop sets, history, safe imports, rollback, reload and offline shell.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });

