import { ChevronDown, ChevronRight, RotateCw } from 'lucide-react'
import { Bar, Stage, Text, Toggle, Window, type Act } from '../../kit'
import { layout, segments } from './diagram.js'
import './dbx.css'

// DB Explorer, a database browser mod for Herdr. Beats: the orders table is
// open on Data; the SQL tab, a query typed and run, three rows; a DELETE typed
// and run, refused because the session is read-only; the Diagram tab, tables
// arriving column by column and the foreign keys drawn between them, orders in
// focus. Hold, then the Data tab is clicked and the scene is where it began.
//
// Fictional data only: a "storefront" shop. Real strings: the tree's project,
// container, database and tables, the breadcrumb, the tabs, the grid, the two
// statements, the refusal and the diagram's tables. Other projects are short.

type Tab = 'data' | 'sql' | 'diagram'
type S = { tab: Tab; sql: string; running: boolean; result: 'none' | 'rows' | 'refused'; editing: boolean; selected: boolean; clearing: boolean }

const initial: S = { tab: 'data', sql: '', running: false, result: 'none', editing: false, selected: false, clearing: false }
const poster: S = { ...initial, tab: 'diagram' }

const QUERY = 'SELECT status, count(*)\nFROM orders\nGROUP BY status;'
const DELETE = 'DELETE FROM orders;'

const TABLES = [
  { name: 'customers', rows: '12.4k' },
  { name: 'orders', rows: '48.1k' },
  { name: 'order_items', rows: '131k' },
  { name: 'payments', rows: '47.6k' },
  { name: 'products', rows: '860' },
  { name: 'categories', rows: '24' },
]

const GRID_COLS = [
  { name: 'id', w: 64 },
  { name: 'customer_id', w: 104 },
  { name: 'status', w: 96 },
  { name: 'total', w: 86 },
  { name: 'created_at', w: 170 },
]
const GRID = [
  ['48112', '9031', 'paid', '84.90', '2026-11-27 18:42'],
  ['48111', '2217', 'shipped', '23.50', '2026-11-27 18:31'],
  ['48110', '9031', 'paid', '112.00', '2026-11-27 18:05'],
  ['48109', '5480', 'refunded', '19.99', '2026-11-27 17:58'],
  ['48108', '7702', 'shipped', '61.25', '2026-11-27 17:40'],
  ['48107', '1309', 'paid', '45.00', '2026-11-27 17:22'],
  ['48106', '6650', 'shipped', '230.10', '2026-11-27 17:03'],
  ['48105', '2217', 'paid', '9.90', '2026-11-27 16:47'],
  ['48104', '8124', 'paid', '74.30', '2026-11-27 16:30'],
  ['48103', '4411', 'shipped', '38.00', '2026-11-27 16:12'],
]
const RESULT = [['paid', '29,804'], ['shipped', '17,388'], ['refunded', '912']]

// The diagram comes from the mod's own layout code.
const col = (name: string, type: string, key = '', fk = false) => ({ name, type, key, fk })
const SCHEMA = [
  { id: 'customers', label: 'customers', columns: [col('id', 'bigint', 'PRI'), col('name', 'text'), col('email', 'text'), col('created_at', 'timestamptz')] },
  { id: 'categories', label: 'categories', columns: [col('id', 'int', 'PRI'), col('name', 'text')] },
  { id: 'orders', label: 'orders', columns: [col('id', 'bigint', 'PRI'), col('customer_id', 'bigint', '', true), col('status', 'text'), col('total', 'numeric'), col('created_at', 'timestamptz')] },
  { id: 'products', label: 'products', columns: [col('id', 'int', 'PRI'), col('category_id', 'int', '', true), col('name', 'text'), col('price', 'numeric')] },
  { id: 'order_items', label: 'order_items', columns: [col('id', 'bigint', 'PRI'), col('order_id', 'bigint', '', true), col('product_id', 'int', '', true), col('qty', 'int')] },
  { id: 'payments', label: 'payments', columns: [col('id', 'bigint', 'PRI'), col('order_id', 'bigint', '', true), col('amount', 'numeric'), col('paid_at', 'timestamptz')] },
]
const LINKS = [
  { from: 'orders', to: 'customers', fromColumn: 'customer_id', toColumn: 'id' },
  { from: 'products', to: 'categories', fromColumn: 'category_id', toColumn: 'id' },
  { from: 'order_items', to: 'orders', fromColumn: 'order_id', toColumn: 'id' },
  { from: 'order_items', to: 'products', fromColumn: 'product_id', toColumn: 'id' },
  { from: 'payments', to: 'orders', fromColumn: 'order_id', toColumn: 'id' },
]
const DG = layout(SCHEMA, LINKS)
const DG_SCALE = 0.88
const DG_X = 16
const DG_Y = 18
const FOCUS = 'orders'

// Colors come from the finished statement, so a keyword takes its color from its first letter
// and grows as it is typed, the way an editor that knows the grammar shows it.
const KEYWORDS = /\b(SELECT|FROM|GROUP|BY|DELETE|WHERE|count)\b/g
function tokens(full: string) {
  const out: { text: string; cls: string }[] = []
  let last = 0
  for (const m of full.matchAll(KEYWORDS)) {
    if (m.index! > last) out.push({ text: full.slice(last, m.index), cls: 'dbx-tx' })
    out.push({ text: m[0], cls: m[0] === 'count' ? 'dbx-fn' : 'dbx-kw' })
    last = m.index! + m[0].length
  }
  if (last < full.length) out.push({ text: full.slice(last), cls: 'dbx-tx' })
  return out
}
const TOKENS = { [QUERY]: tokens(QUERY), [DELETE]: tokens(DELETE) }
function highlight(sql: string) {
  const full = sql && QUERY.startsWith(sql) ? QUERY : DELETE
  let left = sql.length
  return TOKENS[full].map((t, i) => {
    const part = t.text.slice(0, Math.max(0, left))
    left -= t.text.length
    return <span key={i} className={t.cls}>{part}</span>
  })
}

async function script(a: Act<S>) {
  await a.wait(1400)

  a.mark('sql')
  await a.move({ at: 'tab-sql', x: 0.72, y: 0.82 })
  await a.wait(150)
  await a.click()
  await a.set({ tab: 'sql' })
  await a.wait(350)
  await a.move({ at: 'editor', x: 0.2, y: 0.3 })
  await a.click()
  await a.set({ editing: true })
  await a.type('sql', QUERY, { interval: 34 })
  await a.wait(250)
  await a.move({ at: 'run', x: 0.86, y: 0.7 })
  await a.wait(120)
  await a.click()
  await a.set({ running: true })
  await a.wait(420)
  await a.set({ running: false, result: 'rows' })
  await a.wait(1500)

  a.mark('refuse')
  await a.move({ at: 'editor', x: 0.3, y: 0.3 })
  await a.key('ctrl+a')
  await a.set({ selected: true })
  await a.wait(350)
  await a.set({ clearing: true, result: 'none' })
  await a.wait(200)
  await a.set({ sql: '', clearing: false, selected: false })
  await a.wait(80)
  await a.type('sql', DELETE, { interval: 40 })
  await a.wait(250)
  await a.move({ at: 'run', x: 0.86, y: 0.7 })
  await a.wait(120)
  await a.click()
  await a.set({ result: 'refused' })
  await a.wait(1900)

  a.mark('diagram')
  await a.move({ at: 'tab-diagram', x: 0.72, y: 0.82 })
  await a.wait(150)
  await a.click()
  await a.set({ tab: 'diagram', editing: false })
  a.move('rest')
  await a.wait(4200)

  a.mark('reset')
  await a.move({ at: 'tab-data', x: 0.72, y: 0.82 })
  await a.wait(150)
  await a.click()
  await a.set({ tab: 'data' })
  await a.wait(300)
  await a.set({ sql: '', result: 'none', running: false })
  await a.move('home')
  await a.wait(500)
}

function Tree() {
  return (
    <div className="dbx-side">
      <div className="dbx-side__head">
        <span className="dbx-side__title">DB Explorer</span>
        <span className="dbx-dim">3/4 running</span>
        <span className="dbx-grow" />
        <RotateCw size={13} strokeWidth={2} className="dbx-icon" />
      </div>
      <div className="dbx-filter"><Bar w={74} h={5} r={3} tone={2} /></div>
      <div className="dbx-tree">
        <div className="dbx-proj"><span>STOREFRONT</span><span className="dbx-dim">~/code/storefront</span></div>
        <div className="dbx-node dbx-node--conn">
          <ChevronDown size={12} strokeWidth={2} className="dbx-icon" />
          <span className="dbx-dot" data-on />
          <Text className="dbx-strong">storefront-db</Text>
          <span className="dbx-badge">pg</span>
        </div>
        <div className="dbx-node dbx-node--db">
          <ChevronDown size={12} strokeWidth={2} className="dbx-icon" />
          <Text>shop</Text>
          <span className="dbx-grow" />
          <span className="dbx-dim">6</span>
        </div>
        {TABLES.map((t) => (
          <div key={t.name} className="dbx-node dbx-node--table" data-selected={t.name === 'orders' || undefined}>
            <Text>{t.name}</Text>
            <span className="dbx-grow" />
            <span className="dbx-dim">{t.rows}</span>
          </div>
        ))}
        <div className="dbx-proj"><span>BLOG</span><span className="dbx-dim">~/code/blog</span></div>
        <div className="dbx-node dbx-node--conn">
          <ChevronRight size={12} strokeWidth={2} className="dbx-icon" />
          <span className="dbx-dot" data-on />
          <Text className="dbx-strong">ddev-blog-db</Text>
          <span className="dbx-badge">mysql</span>
        </div>
        <div className="dbx-proj"><span>ANALYTICS</span><span className="dbx-dim">~/code/analytics</span></div>
        <div className="dbx-node dbx-node--conn">
          <ChevronRight size={12} strokeWidth={2} className="dbx-icon" />
          <span className="dbx-dot" />
          <Text className="dbx-muted">analytics-db</Text>
          <span className="dbx-badge">maria</span>
        </div>
      </div>
    </div>
  )
}

function Grid({ cols, rows, show, status }: { cols: { name: string; w: number }[]; rows: string[][]; show: boolean; status?: number }) {
  return (
    <div className="dbx-grid" data-show={show || undefined}>
      <div className="dbx-grid__head">
        <span className="dbx-grid__n">#</span>
        {cols.map((c) => <span key={c.name} style={{ width: c.w }}>{c.name}</span>)}
      </div>
      {rows.map((r, i) => (
        <div key={i} className="dbx-grid__row" style={{ transitionDelay: show ? `${i * 45}ms` : '0ms' }}>
          <span className="dbx-grid__n">{i + 1}</span>
          {r.map((v, j) => (
            <span key={j} style={{ width: cols[j].w }} className={j === status ? `dbx-st dbx-st--${v}` : undefined}>{v}</span>
          ))}
        </div>
      ))}
    </div>
  )
}

function Diagram({ show }: { show: boolean }) {
  const z = 1
  const X = (v: number) => v
  const Y = (v: number) => v
  const order = ['customers', 'categories', 'orders', 'products', 'order_items', 'payments']
  return (
    <div className="dbx-dg" data-show={show || undefined}>
      <div className="dbx-dg__plane" style={{ transform: `translate(${DG_X}px, ${DG_Y}px) scale(${DG_SCALE})` }}>
      {DG.routes.map((r: any, i: number) => {
        const hot = r.from === FOCUS || r.to === FOCUS
        const [ex, ey] = r.points[r.points.length - 1]
        const [sx, sy] = r.points[0]
        return (
          <div key={i} className="dbx-dg__link" data-hot={hot || undefined} style={{ transitionDelay: show ? `${700 + i * 90}ms` : '0ms' }}>
            {segments(r.points, hot ? 2 : 1.4).map((s: any, j: number) => (
              <span key={j} className="dbx-dg__seg" style={{ left: X(s.x), top: Y(s.y), width: Math.max(1, s.w * z), height: Math.max(1, s.h * z) }} />
            ))}
            <span className="dbx-dg__dot" style={{ left: X(ex) - 3, top: Y(ey) - 3 }} />
            <span className="dbx-dg__bar" style={{ left: X(sx) + 3, top: Y(sy) - 5 }} />
          </div>
        )
      })}
      {DG.boxes.map((b: any) => {
        const t = SCHEMA.find((x) => x.id === b.id)!
        const i = order.indexOf(b.id)
        return (
          <div key={b.id} className="dbx-dg__box" data-focus={b.id === FOCUS || undefined}
            style={{ left: X(b.x), top: Y(b.y), width: b.w * z, height: b.h * z, transitionDelay: show ? `${i * 110}ms` : '0ms' }}>
            <div className="dbx-dg__title"><span>{t.label}</span></div>
            {t.columns.map((c) => (
              <div key={c.name} className="dbx-dg__col">
                <span className={c.key === 'PRI' ? 'dbx-pk' : c.fk ? 'dbx-fk' : 'dbx-nokey'}>{c.key === 'PRI' ? 'PK' : c.fk ? 'FK' : ''}</span>
                <span className="dbx-dg__name" data-key={c.key === 'PRI' || undefined}>{c.name}</span>
                <span className="dbx-dim">{c.type}</span>
              </div>
            ))}
          </div>
        )
      })}
      </div>
    </div>
  )
}

export default function DbExplorerDemo() {
  return (
    <Stage
      width={960}
      height={540}
      initial={initial}
      poster={poster}
      script={script}
      theme="dark"
      accent="#7aa2f7"
      keys="bottom-right"
      cursor={{ at: { x: 820, y: 470 } }}
      className="dbx"
    >
      {(s) => (
        <>
          <Window className="dbx-win" lights="grey" title="storefront">
            <div className="dbx-app">
              <Tree />
              <div className="dbx-main">
                <div className="dbx-crumb">
                  <span className="dbx-dim">storefront › storefront-db › shop ›</span>
                  <Text className="dbx-strong">orders</Text>
                  <span className="dbx-dim dbx-sep">≈ 48.1k rows · 9.1 MB</span>
                </div>
                <div className="dbx-tabs">
                  {(['data', 'structure', 'sql', 'diagram'] as const).map((t) => (
                    <span key={t} className="dbx-tab" data-active={s.tab === t || undefined}
                      data-target={t === 'structure' ? undefined : `tab-${t}`} data-cursor="pointer">
                      {t === 'sql' ? 'SQL' : t[0].toUpperCase() + t.slice(1)}
                    </span>
                  ))}
                </div>

                <div className="dbx-view" data-show={s.tab === 'data' || undefined}>
                  <div className="dbx-tool">
                    <div className="dbx-search"><Bar w={120} h={5} r={3} tone={2} /></div>
                    <span className="dbx-dim">first 200 rows</span>
                  </div>
                  <Grid cols={GRID_COLS} rows={GRID} show={s.tab === 'data'} status={2} />
                </div>

                <div className="dbx-view" data-show={s.tab === 'sql' || undefined}>
                  <div className="dbx-editor" data-target="editor" data-cursor="ibeam" data-focus={s.editing || undefined}>
                    <div className="dbx-lines">{[1, 2, 3].map((n) => <span key={n}>{n}</span>)}</div>
                    <pre className="dbx-code" data-typing data-selected={s.selected || undefined} data-clearing={s.clearing || undefined}>{highlight(s.sql)}{s.editing && <span className="dbx-caret" />}</pre>
                  </div>
                  <div className="dbx-tool">
                    <span className="dbx-run" data-target="run" data-cursor="pointer" data-busy={s.running || undefined}>Run ⌃↵</span>
                    <Toggle on={false} className="dbx-toggle" />
                    <span className="dbx-muted">Allow changes</span>
                    <span className="dbx-dim dbx-info dbx-sep" data-show={s.result === 'rows' || undefined}>3 rows · 41 ms</span>
                  </div>
                  <div className="dbx-refused" data-show={s.result === 'refused' || undefined}>
                    This statement can change the database. Switch on “Allow changes” to run it.
                  </div>
                  <Grid cols={[{ name: 'status', w: 110 }, { name: 'count', w: 90 }]} rows={RESULT} show={s.result === 'rows'} />
                </div>

                <div className="dbx-view" data-show={s.tab === 'diagram' || undefined}>
                  <div className="dbx-tool">
                    <span className="dbx-chip" data-on>All tables</span>
                    <span className="dbx-chip">Around orders</span>
                    <span className="dbx-dim dbx-sep">6 tables · 5 foreign keys</span>
                  </div>
                  <Diagram show={s.tab === 'diagram'} />
                </div>
              </div>
            </div>
          </Window>
          <div className="dbx-pt" data-target="rest" style={{ left: 600, top: 505 }} />
          <div className="dbx-pt" data-target="home" style={{ left: 820, top: 470 }} />
        </>
      )}
    </Stage>
  )
}
