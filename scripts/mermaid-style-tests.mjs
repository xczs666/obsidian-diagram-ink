import assert from 'node:assert/strict';

/** Verify painted SVG colours, rather than only the white canvas behind it. */
export async function runMermaidStyles({ session, check, open }) {
  const { page } = session;
  const canvas = () => page.locator('.markdown-preview-view .crossnote-canvas').first();
  const expected = { node: 'rgb(241, 241, 241)', border: 'rgb(24, 24, 24)', text: 'rgb(0, 0, 0)', line: 'rgb(24, 24, 24)', arrow: 'rgb(24, 24, 24)' };
  const colours = el => {
    const root = el.shadowRoot?.querySelector('svg') ?? el;
    const shape = root.querySelector('.pele-node rect');
    return {
      node: getComputedStyle(shape).fill,
      border: getComputedStyle(shape).stroke,
      text: getComputedStyle(root.querySelector('.pele-node text')).fill,
      line: getComputedStyle(root.querySelector('.pele-edge path')).stroke,
      arrow: getComputedStyle(root.querySelector('.pele-marker')).fill,
    };
  };
  const verify = async (name, locator = canvas()) => {
    const actual = await locator.evaluate(colours);
    assert.deepEqual(actual, expected, name);
    check(name, true, { colours: actual });
  };
  await open('palette', 'flowchart LR\nA[hello] --> B[Other]');
  await verify('Mermaid flowchart paints light nodes, black labels and dark borders, lines and arrows');
  const theme = await page.evaluate(() => document.body.classList.contains('theme-dark') ? 'theme-dark' : 'theme-light');
  try {
    for (const name of ['theme-dark', 'theme-light']) {
      await page.evaluate(name => {
        document.body.classList.remove('theme-dark', 'theme-light'); document.body.classList.add(name);
        document.documentElement.style.setProperty('--pele-surface', '#112233');
        document.documentElement.style.setProperty('--pele-fg', '#ffffff');
        document.documentElement.style.setProperty('--pele-line', '#ff0000');
      }, name);
      await verify(`Mermaid SVG colours resist inherited host variables in ${name}`);
    }
  } finally {
    await page.evaluate(theme => {
      document.body.classList.remove('theme-dark', 'theme-light'); document.body.classList.add(theme);
      for (const property of ['--pele-surface', '--pele-fg', '--pele-line']) document.documentElement.style.removeProperty(property);
    }, theme);
  }
  await page.locator('.markdown-preview-view .crossnote-diagram button').filter({ hasText: '查看大图' }).click();
  await page.locator('.crossnote-viewer-viewport').waitFor();
  await verify('Enlarged Mermaid preserves the diagram palette', page.locator('.crossnote-viewer-stage'));
  await verify('Mermaid minimap preserves the diagram palette', page.locator('.crossnote-viewer-overview-image'));
  await page.keyboard.press('Escape');
  const exported = await page.evaluate(async () => {
    const p = app.plugins.plugins['diagram-ink'], html = await p.snapshot(app.workspace.getMostRecentLeaf().view);
    const iframe = document.createElement('iframe');
    try {
      const loaded = new Promise(resolve => iframe.onload = resolve);
      iframe.srcdoc = html; document.body.append(iframe); await loaded;
      const root = iframe.contentDocument.querySelector('.pele-flowchart');
      const shape = root.querySelector('.pele-node rect');
      const style = el => iframe.contentWindow.getComputedStyle(el);
      return { node: style(shape).fill, border: style(shape).stroke, text: style(root.querySelector('.pele-node text')).fill, line: style(root.querySelector('.pele-edge path')).stroke, arrow: style(root.querySelector('.pele-marker')).fill };
    } finally { iframe.remove(); }
  });
  assert.deepEqual(exported, expected);
  check('Standalone static HTML paints the same Mermaid node, text and line colours', true);
  await page.screenshot({ path: session.directory + '/mermaid-palette.png' });
  await open('sequence-palette', 'sequenceDiagram\nparticipant A as hello\nparticipant B as Other\nA->>B: Request');
  await verify('Mermaid sequence diagrams use the same light palette');
  await open('explicit-palette', 'flowchart LR\nA[hello] --> B[Other]\nclassDef custom fill:#ffe4b5,stroke:#b22222,color:#003399\nclass A custom\nlinkStyle default stroke:#008000');
  const explicit = await canvas().evaluate(colours);
  check('Explicit source colours retain precedence over Mermaid defaults', explicit.node === 'rgb(255, 228, 181)' && explicit.border === 'rgb(178, 34, 34)' && explicit.text === 'rgb(0, 51, 153)' && explicit.line === 'rgb(0, 128, 0)', { colours: explicit });
}
