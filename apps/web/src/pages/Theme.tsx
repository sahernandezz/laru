/** Ajustes › Apariencia: the interface's language, then the variants of Lusitania, each card in its own colours; each choice applies at once. */
import { useState } from 'react';
import { forgetSeen, seenCount, setShowAlways, showAlways } from '../lib/learned.ts';
import { currentTheme, setTheme, THEMES } from '../lib/theme.ts';
import { tr } from '../lib/i18n.ts';
import { Code, Lead, Segmented } from '../components/ui.tsx';
import { LanguagePick } from './Language.tsx';

/** A few lines of code, coloured as Laru colours code: each card shows its own theme's syntax. */
const SAMPLE = `${tr('// el flujo pasa')}\n@Get("/x") Run go() {\n  return this.ok(84);\n}`;

/** The explanations of how to read each screen: folded behind ⓘ once seen, or always whole; and the seen ones, shown again. */
function ExplanationsPick() {
  const [always, setAlways] = useState(showAlways);
  const [seen, setSeen] = useState(seenCount);
  return (
    <div className="look-expl">
      <Segmented<'fold' | 'always'> label={tr('Explicaciones')} value={always ? 'always' : 'fold'} onChange={(k) => { setShowAlways(k === 'always'); setAlways(k === 'always'); }}
        options={[{ key: 'fold', label: tr('Plegar las que ya viste') }, { key: 'always', label: tr('Mostrar siempre') }]} />
      <p className="faint">{tr('Una leyenda, una pista o lo que guarda una sección se ve entera la primera vez; después espera detrás de ⓘ: pasa el ratón para leerla o púlsalo para abrirla.')}</p>
      {seen > 0 && !always && <button type="button" className="btn sm" onClick={() => { forgetSeen(); setSeen(0); }}>{tr('Volver a mostrar las {n} que ya viste', { n: seen })}</button>}
    </div>
  );
}

export function Theme() {
  const [at, setAt] = useState(currentTheme);
  return (
    <div className="page">
      <div className="head"><div><h1>{tr('Apariencia')}</h1><Lead short={tr('El idioma y los colores de la interfaz, guardados en este navegador')}>{tr('El idioma de la interfaz (la documentación de cada workspace sigue en el suyo) y las variantes de Lusitania, el tema de VS Code, con su paleta Material Oceanic en el código. Se guardan en este navegador.')}</Lead></div></div>
      <section className="look-row" aria-label={tr('Idioma')}><h2 className="section-h">{tr('Idioma')}</h2><LanguagePick /></section>
      <section className="look-row" aria-label={tr('Explicaciones')}><h2 className="section-h">{tr('Explicaciones')}</h2><ExplanationsPick /></section>
      <h2 className="section-h">{tr('Tema')}</h2>
      <div className="themes" role="radiogroup" aria-label={tr('Tema')}>
        {THEMES.map((t) => (
          <button key={t.id} type="button" role="radio" aria-checked={at === t.id} className="theme-card" data-theme={t.id} onClick={() => { setTheme(t.id); setAt(t.id); }}>
            <span className="shot" aria-hidden="true"><i /><pre data-lang="ts"><Code text={SAMPLE} lang="ts" /></pre></span>
            <span className="name">{t.name}<span>{t.light ? tr('claro') : tr('oscuro')}</span></span>
          </button>
        ))}
      </div>
    </div>
  );
}
