// Adapt the retained Wix markup without duplicating page content or form state.
const tags = (nodes = []) => nodes.filter((node) => node.type === 'tag');
const text = (node) => node.type === 'text' ? node.data : (node.children || []).map(text).join('');
const find = (nodes, predicate) => {
  for (const node of tags(nodes)) {
    if (predicate(node)) return node;
    const found = find(node.children, predicate);
    if (found) return found;
  }
};
export function navigationFromNodes(nodes) {
  const nav = find(nodes, (node) => node.name === 'nav');
  const list = nav && find(nav.children, (node) => node.name === 'ul');
  return tags(list?.children).filter((node) => node.name === 'li' && !node.attribs.id?.includes('__more__')).map((node) => {
    const trigger = tags(node.children).find((child) => child.name === 'a' || child.attribs.role === 'button');
    const submenu = tags(node.children).find((child) => child.name === 'ul');
    return { label: trigger ? text(trigger).trim() : '', href: trigger?.attribs.href,
      links: tags(submenu?.children).map((item) => find([item], (child) => child.name === 'a')).filter(Boolean).map((link) => ({label:text(link).trim(), href:link.attribs.href})) };
  }).filter((group) => group.label);
}
// Site-wide type system: give every paragraph / heading in a Wix rich-text block one role, so globals.css can size,
// colour and space it the same way on every page whatever the exported Wix styles say.
//   title    page title (h1; hero titles keep their own size)
//   section  section heading            card     card title, staff name
//   subhead  small heading in a section lead     intro / subtitle paragraph
//   body     body copy                  small    small print     eyebrow  short all-caps label
//   display  big numbers (stats)        spacer   empty Wix paragraph used as a line break
const HEADING_CLASSES = new Set(['font_0', 'font_1', 'font_2', 'font_3', 'font_4', 'font_5', 'font_6']);
const DEFAULT_SIZE = { font_0: 100, font_1: 60, font_2: 48, font_3: 40, font_4: 32, font_5: 20, font_6: 20, font_7: 16, font_8: 16, font_9: 14, font_10: 12 };
const fontSizeOf = (node) => {
  let size = 0;
  const visit = (n) => {
    if (n.type !== 'tag') return;
    const m = (n.attribs.style || '').match(/font-size:\s*([\d.]+)px/);
    if (m) size = Math.max(size, parseFloat(m[1]));
    (n.children || []).forEach(visit);
  };
  visit(node);
  return size;
};
const cleanText = (node) => text(node).replace(/[\s​ ﻿]+/g, ' ').trim();
const isProse = (t) => /[.!?。！？:：]["'”’)）]?$/.test(t) || t.length >= 90;
export function typeRole(el) {
  const t = cleanText(el);
  if (!t && !find(el.children, (n) => ['img', 'a', 'button', 'iframe', 'svg'].includes(n.name))) return 'spacer';
  const classes = (el.attribs.class || '').split(/\s+/);
  const fontClass = classes.find((c) => /^font_\d+$/.test(c)) || '';
  const size = fontSizeOf(el) || DEFAULT_SIZE[fontClass] || 16;
  const heading = HEADING_CLASSES.has(fontClass) || /^h[1-6]$/.test(el.name);
  const long = t.length > 70;
  if (el.name === 'h1') return 'title';
  if (heading) {
    if (size >= 24 && /^[\d$][\d,.+%]*\s*\S*$/.test(t)) return 'display';
    if (size >= 26) return 'section';
    if (fontClass === 'font_0' && el.name !== 'p') return 'section';
    if (long) return 'lead';
    if (fontClass === 'font_6' || el.name === 'h6') return 'subhead';
    return 'card';
  }
  if (size >= 18) return long ? 'lead' : 'subhead';
  if (size <= 14) return t.length <= 40 && t === t.toUpperCase() && /[A-Z]/.test(t) ? 'eyebrow' : 'small';
  return 'body';
}
const fontKey = (el) => `${(el.attribs.class || '').match(/font_\d+/)?.[0] || ''}|${fontSizeOf(el)}`;
function markTypeRoles(block) {
  let prev = null;
  for (const el of tags(block.children)) {
    if (!/^(p|h[1-6]|ul|ol)$/.test(el.name)) continue;
    let role = el.name === 'ul' || el.name === 'ol' ? 'list' : typeRole(el);
    // A heading or intro that Wix split over two paragraphs keeps one role.
    if (prev && prev.role === 'lead' && role === 'subhead' && prev.font === fontKey(el)) role = 'lead';
    el.attribs['data-km-type'] = role;
    if (role === 'spacer') continue;
    // Age range under a section heading ("Prenatal–Age 3") stays a smaller line, styled like a small heading.
    if (role === 'section' && fontSizeOf(el) >= 36) {
      const mark = (n) => { if (n.type !== 'tag') return; const m = (n.attribs.style || '').match(/font-size:\s*([\d.]+)px/);
        if (m && parseFloat(m[1]) < 30) { n.attribs['data-km-inline'] = 'subhead'; let up = n.parent; while (up && up !== el && up.name === 'span') { up.attribs['data-km-inline'] = 'subhead'; up = up.parent; } }
        (n.children || []).forEach(mark); };
      mark(el);
    }
    if (find([el], (n) => /\bcolor_(11|36)\b/.test(n.attribs.class || '') || /color:\s*(#fff\b|#ffffff|white|rgb\(255,\s*255,\s*255\))/i.test(n.attribs.style || ''))) el.attribs['data-km-light'] = '';
    // Space between paragraphs only where both are running text; short lines (address, hours, phone) stay together.
    if (prev && ['body', 'lead', 'small', 'list'].includes(role) && ['body', 'lead', 'small', 'list'].includes(prev.role)) {
      const t = cleanText(el);
      if (role === 'list' || prev.role === 'list' || (isProse(prev.text) && (isProse(t) || t.length >= 40))) el.attribs['data-km-gap'] = '';
    }
    prev = { role, text: cleanText(el), font: fontKey(el) };
  }
}

export function markResponsiveNode(node) {
  const classes = (node.attribs.class || '').split(/\s+/);
  const add = (value) => { node.attribs.class = `${node.attribs.class || ''} ${value}`.trim(); };
  if (classes.includes('wixui-rich-text') && !node.attribs['data-km-typed']) {
    node.attribs['data-km-typed'] = '';
    markTypeRoles(node);
  }
  // Four-card repeaters share the same image-and-copy layout across program pages.
  let repeater = node.parent;
  if (classes.includes('wixui-repeater__item')) {
    while (repeater && !(repeater.attribs?.class || '').split(/\s+/).includes('wixui-repeater')) repeater = repeater.parent;
  }
  const countCards = (parent) => tags(parent?.children).reduce((count, child) =>
    count + ((child.attribs.class || '').split(/\s+/).includes('wixui-repeater__item') ? 1 : countCards(child)), 0);
  if (classes.includes('wixui-repeater__item') && repeater && countCards(repeater) === 4) {
    const layout = find(node.children, (item) => item.attribs['data-testid'] === 'mesh-container-content');
    if (layout && tags(layout.children).filter((item) =>
        (item.attribs.class || '').split(/\s+/).includes('wixui-image')).length === 1) {
      layout.attribs.class = `${layout.attribs.class || ''} km-four-card-layout`.trim();
      // Blank paragraphs (a lone space) at the top of a description push it away from its title; mark them so
      // CSS can drop them and the title/description gap stays the same in every card.
      for (const block of tags(layout.children)) {
        if (!(block.attribs.class || '').split(/\s+/).includes('wixui-rich-text')) continue;
        for (const para of tags(block.children)) if (para.name === 'p' && !text(para).replace(/[\s\u200b\u00a0]/g, '')) para.attribs['data-km-blank'] = '';
      }
    }
  }
  // Text + photo strips: mark the text column with the side its photo is on, so its background can run on behind
  // the photo's rounded corners (globals.css).
  if (node.attribs['data-testid'] === 'columns') {
    const has = (n, cls) => !!find(n.children, (item) => (item.attribs.class || '').split(/\s+/).includes(cls));
    const cols = tags(node.children).filter((item) => (item.attribs.class || '').split(/\s+/).includes('wixui-column-strip__column'));
    const isText = (col) => has(col, 'wixui-rich-text') && !find(col.children, (item) => item.name === 'h1');
    const isPhoto = (col) => !has(col, 'wixui-rich-text') && !!tags(col.children).find((item) => item.attribs['data-hook'] === 'bgLayers' && find(item.children, (img) => img.name === 'img'));
    cols.forEach((col, i) => {
      if (!isText(col)) return;
      if (cols[i + 1] && isPhoto(cols[i + 1])) col.attribs['data-km-photo-side'] = 'right';
      else if (cols[i - 1] && isPhoto(cols[i - 1])) col.attribs['data-km-photo-side'] = 'left';
    });
  }
  if (node.attribs['data-testid'] === 'mesh-container-content') {
    if (tags(node.children).some((child) => (child.attribs.class || '').split(/\s+/).includes('wixui-rich-text') && find(child.children, (item) => item.name === 'h1'))) add('km-localized-hero-layout');
    for (const child of tags(node.children)) {
      child.attribs['data-responsive-item'] = '';
      // Empty Wix boxes are backplates positioned behind neighboring content.
      // Remove only these decorations from the narrow-screen document flow.
      if (child.name === 'div' && !text(child).trim() &&
          find(child.children, (item) => (item.attribs.class || '').split(/\s+/).includes('wixui-box')) &&
          !find(child.children, (item) => ['img','iframe','svg','video','a','button','input'].includes(item.name))) {
        child.attribs['data-responsive-decoration'] = '';
      }
    }
    if (!tags(node.children).length) add('km-empty-layout');
  }
  if (classes.includes('wixui-section') && !text(node).trim() &&
      !find(node.children, (item) => ['img','iframe','a','button'].includes(item.name))) add('km-background-section');
  if (classes.includes('wixui-column-strip__column') && !text(node).trim()) add('km-background-column');
  if (classes.includes('wixui-rich-text') && find(node.children, (item) => item.name === 'h1')) add('km-localized-hero-title');
  if (classes.includes('wixui-image')) {
    const image = find(node.children, (item) => item.name === 'img');
    if (image && Number(image.attribs.width) > 0 && Number(image.attribs.width) <= 160) add('km-small-image');
  }
}
