// PropDesk: SPA en JavaScript puro con ruteo por hash. Los datos viven en el servidor (PostgreSQL).
{
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const view = $('#view');
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (v, c) => (c === 'USD' ? 'US$ ' : '$ ') + Math.round(v || 0).toLocaleString('es-AR');
  const fmtDate = iso => iso ? new Date(iso).toLocaleDateString('es-AR', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
  const fmtTime = iso => new Date(iso).toLocaleString('es-AR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const daysBetween = (a, b = Date.now()) => Math.max(0, Math.floor((new Date(b) - new Date(a)) / 864e5));
  const localDate = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const pct = x => (x * 100).toFixed(1).replace('.', ',') + '%';
  const avg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;
  const hue = s => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
  const photoSrc = ph => String(ph);
  const closedLabel = op => op === 'Venta' ? 'Vendida' : 'Alquilada';
  const stClass = st => 'st-' + st.split(' ')[0];
  const ICON = {
    chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    home: '<path d="M3 11 12 3l9 8v10H3z"/><path d="M9 21v-6h6v6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    scan: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
    msg: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
    fb: '<path d="M15 3h-2.5A3.5 3.5 0 0 0 9 6.5V9H7v3h2v9h3v-9h2.5l.5-3h-3V7a1 1 0 0 1 1-1h2z"/>',
    wa: '<path d="M3.5 20.5 5 16a8 8 0 1 1 3 3z"/><path d="M9 9.5c.5 2 2.5 4 4.5 4.5l1-1.2 2 1-.4 1.4c-3.5.6-7.6-3.5-7-7l1.4-.4 1 2z"/>',
  };
  const icon = k => `<svg class="ico" viewBox="0 0 24 24">${ICON[k]}</svg>`;

  let db, draft = null;
  const ui = {
    period: 90,
    props: { q: '', op: '', type: '', st: '', sort: 'reciente' },
    an: { sort: 'score', dir: -1 },
    msg: { sel: null, q: '', st: '', tag: '', ch: '' },
  };

  const putProp = p => { const i = db.props.findIndex(x => x.id === p.id); if (i >= 0) db.props[i] = p; else db.props.push(p); return p; };
  const putConv = c => { const ex = db.convs.find(x => x.id === c.id); if (ex) { for (const k of Object.keys(ex)) delete ex[k]; Object.assign(ex, c); return ex; } db.convs.push(c); return c; };
  // Cambios chicos en una conversación: se aplican al instante y se guardan en segundo plano.
  function persistConv(c, fields) {
    Object.assign(c, fields);
    API.patchConv(c.id, fields).then(r => { putConv(r.conversation); db.tagset = r.tagset; }).catch(e => toast(e.message));
  }
  function toast(t) {
    $('.toast')?.remove();
    const d = document.createElement('div'); d.className = 'toast'; d.setAttribute('role', 'status'); d.textContent = t;
    document.body.append(d); setTimeout(() => d.remove(), 3200);
  }
  function modal(html, onMount) {
    const m = document.createElement('div'); m.className = 'modal';
    m.innerHTML = `<div class="box" role="dialog" aria-modal="true">${html}</div>`;
    const close = () => { m.remove(); removeEventListener('keydown', k); };
    const k = e => { if (e.key === 'Escape') close(); };
    m.addEventListener('click', e => { if (e.target === m || e.target.closest('[data-close]')) close(); });
    addEventListener('keydown', k);
    document.body.append(m);
    onMount?.(m, close);
    $('input,select,textarea,button', m)?.focus();
  }
  function confirmBox(text, okLabel, onOk) {
    modal(`<h2>${esc(text)}</h2><div class="row"><button class="btn danger" id="ok">${esc(okLabel)}</button><button class="btn ghost" data-close>Cancelar</button></div>`,
      (m, close) => $('#ok', m).onclick = () => { close(); onOk(); });
  }

  // ---------- Métricas derivadas ----------
  const propConvs = p => db.convs.filter(c => c.pid === p.id);
  function pstats(p) {
    const n = propConvs(p).length;
    const views = p.views || 0;
    const conv = views ? n / views : 0;
    const ppm = p.area ? p.price / p.area : 0;
    let peers = db.props.filter(q => q.id !== p.id && q.op === p.op && q.cur === p.cur && q.area && q.barrio === p.barrio && (q.type === 'Terreno') === (p.type === 'Terreno'));
    if (!peers.length) peers = db.props.filter(q => q.id !== p.id && q.op === p.op && q.cur === p.cur && q.area && (q.type === 'Terreno') === (p.type === 'Terreno'));
    const zone = avg(peers.map(q => q.price / q.area));
    const diff = zone && ppm ? ppm / zone - 1 : null;
    const days = p.publishedAt ? daysBetween(p.publishedAt, p.closedAt || Date.now()) : 0;
    const pending = propConvs(p).filter(c => !c.msgs.some(m => m.from === 'agente')).length;
    return { n, views, conv, ppm, zone, diff, days, pending };
  }
  const globalConv = () => { const ps = db.props.filter(p => p.views); return avg(ps.map(p => propConvs(p).length / p.views)); };
  function score(p, s, g) {
    if (p.status === 'Borrador') return 0;
    let x = 50;
    x += Math.max(-25, Math.min(25, (g ? s.conv / g - 1 : 0) * 25));
    if (s.diff != null && s.diff > 0) x -= Math.min(25, s.diff * 80);
    if (s.diff != null && s.diff < 0) x += Math.min(10, -s.diff * 40);
    x += Math.min(10, p.photos.length * 2.5);
    if (s.days > 90 && p.status === 'Publicada') x -= 10;
    if ((p.desc || '').length > 120) x += 5;
    return Math.round(Math.max(0, Math.min(100, x)));
  }
  function tips(p, s, g) {
    const t = [];
    if (p.status === 'Borrador') return ['Todavía es un borrador: completala y publicala para empezar a recibir consultas.'];
    if (s.pending) t.push(`${s.pending} consulta${s.pending > 1 ? 's' : ''} sin responder.`);
    if (s.diff != null && s.diff > 0.12) t.push(`El precio por m² está ${Math.round(s.diff * 100)}% por encima del promedio de propiedades comparables: evaluá un ajuste.`);
    if (g && s.views > 200 && s.conv < g * 0.7) t.push('Tiene muchas visitas pero pocas consultas: revisá precio, fotos y descripción.');
    if (p.photos.length < 4) t.push(`Tiene ${p.photos.length} foto${p.photos.length === 1 ? '' : 's'}: sumá más ambientes para mostrar mejor la propiedad.`);
    if ((p.desc || '').length < 120) t.push('La descripción es breve: agregá detalles de ubicación, estado y servicios.');
    if (s.days > 90 && p.status === 'Publicada') t.push(`Lleva ${s.days} días publicada: conviene revisar la estrategia de comercialización.`);
    return t;
  }
  const lastAt = c => +new Date(c.msgs[c.msgs.length - 1].at);
  const allTags = () => [...new Set([...(db.tagset || []), ...db.convs.flatMap(c => c.tags)])].sort((a, b) => a.localeCompare(b));
  const tagHTML = (t, rm) => `<span class="tag ${rm ? '' : 'ro'}" style="--h:${hue(t)}">${esc(t)}${rm ? `<button data-act="untag" data-tag="${esc(t)}" aria-label="Quitar etiqueta ${esc(t)}">×</button>` : ''}</span>`;

  // ---------- Router ----------
  function parse() {
    const m = location.hash.slice(1).match(/^([a-z]+)(?:-(\d+))?$/);
    return m ? [m[1], m[2] ? +m[2] : null] : ['metricas', null];
  }
  function render() {
    const [name, id] = parse();
    const sec = { propiedad: 'propiedades', editar: 'publicar' }[name] || name;
    $$('.side a').forEach(a => a.classList.toggle('on', a.dataset.r === sec));
    const unread = db.convs.filter(c => c.unread).length;
    $('#unread').textContent = unread || '';
    $('#unread').hidden = !unread;
    view.onclick = view.oninput = view.onchange = view.onsubmit = view.onkeydown = null;
    ({ metricas: vMetrics, propiedades: vProps, propiedad: vProp, publicar: vForm, editar: vForm, analisis: vAnalysis, mensajes: vMsgs, conexiones: vConn }[name] || vMetrics)(id);
  }
  function route() { render(); window.scrollTo(0, 0); }

  // ---------- Vista: métricas ----------
  function vMetrics() {
    const P = ui.period, from = Date.now() - P * 864e5;
    const inRange = c => +new Date(c.at) >= from;
    const cs = db.convs.filter(inRange);
    const prev = db.convs.filter(c => { const t = +new Date(c.at); return t < from && t >= from - P * 864e5; }).length;
    const change = prev ? Math.round((cs.length / prev - 1) * 100) : null;
    const answered = cs.filter(c => c.msgs.some(m => m.from === 'agente'));
    const rts = answered.map(c => (new Date(c.msgs.find(m => m.from === 'agente').at) - new Date(c.msgs[0].at)) / 36e5);
    const rt = avg(rts);
    const fast = rts.filter(h => h <= 1).length;
    const active = db.props.filter(p => p.status === 'Publicada').length;
    const closed = db.props.filter(p => p.closedAt && +new Date(p.closedAt) >= from);
    const views = db.props.reduce((a, p) => a + (p.views || 0), 0);

    const months = []; const now = new Date();
    for (let i = 5; i >= 0; i--) { const m = new Date(now.getFullYear(), now.getMonth() - i, 1); months.push({ k: m.getFullYear() * 12 + m.getMonth(), label: m.toLocaleDateString('es-AR', { month: 'short' }), n: 0 }); }
    db.convs.forEach(c => { const t = new Date(c.at); const m = months.find(x => x.k === t.getFullYear() * 12 + t.getMonth()); if (m) m.n++; });
    const maxM = Math.max(1, ...months.map(m => m.n));

    const count = (arr, f) => { const o = {}; arr.forEach(x => { const k = f(x); o[k] = (o[k] || 0) + 1; }); return Object.entries(o).sort((a, b) => b[1] - a[1]); };
    const byCh = count(cs, c => c.channel);
    const bySt = ['Nuevo', 'Respondido', 'En seguimiento', 'Cerrado'].map(s => [s, cs.filter(c => c.status === s).length]);
    const byTag = count(cs.flatMap(c => c.tags.map(t => ({ t }))), x => x.t).slice(0, 6);
    const bars = (rows, hiFirst) => { const mx = Math.max(1, ...rows.map(r => r[1])); return `<div class="bars">${rows.map((r, i) => `<div class="bar"><span>${esc(r[0])}</span><span class="t"><i class="${hiFirst && i === 0 ? 'hi' : ''}" style="width:${r[1] / mx * 100}%"></i></span><b>${r[1]}</b></div>`).join('')}</div>`; };
    const top = db.props.filter(p => p.status !== 'Borrador').map(p => ({ p, n: cs.filter(c => c.pid === p.id).length })).sort((a, b) => b.n - a.n).slice(0, 5);
    const today = localDate();
    const due = db.convs.filter(c => c.followUp && c.followUp <= today && c.status !== 'Cerrado').sort((a, b) => a.followUp.localeCompare(b.followUp));

    view.innerHTML = `
      <header class="ph"><div><h1>${cs.length} consultas en los últimos ${P} días</h1>
        <p>${change == null ? 'Sin datos del período anterior.' : `<span class="${change >= 0 ? 'up' : 'down'}">${change >= 0 ? '+' : ''}${change}%</span> frente a los ${P} días previos.`} ${db.convs.filter(c => c.status === 'Nuevo').length} siguen sin respuesta.</p></div>
        <div class="seg" role="group" aria-label="Período">${[30, 90, 180].map(d => `<button data-p="${d}" class="${d === P ? 'on' : ''}">${d} días</button>`).join('')}</div></header>
      <section class="hero">
        <div class="big"><span>Tiempo medio de primera respuesta</span><b>${rt < 1 ? Math.round(rt * 60) + ' min' : rt.toFixed(1).replace('.', ',') + ' h'}</b><span>${answered.length ? Math.round(fast / answered.length * 100) : 0}% respondidas en menos de 1 hora</span></div>
        <div class="chart"><h2>Consultas por mes</h2><div class="cols">${months.map((m, i) => `<div><i class="${i === 5 ? 'cur' : ''}" style="height:${m.n / maxM * 100}%"><em>${m.n}</em></i><span>${esc(m.label)}</span></div>`).join('')}</div></div>
      </section>
      <section class="kpis">
        <div class="kpi"><b>${active}</b><span>Propiedades publicadas</span></div>
        <div class="kpi"><b>${views.toLocaleString('es-AR')}</b><span>Visitas acumuladas a publicaciones</span></div>
        <div class="kpi"><b>${cs.length ? pct(answered.length / cs.length) : '—'}</b><span>Tasa de respuesta</span></div>
        <div class="kpi"><b>${closed.length}</b><span>Operaciones cerradas en el período</span></div>
        <div class="kpi"><b>${due.length}</b><span>Seguimientos vencidos o para hoy</span></div>
      </section>
      <section class="grid2">
        <div class="panel"><h2>Consultas por canal</h2>${bars(byCh, true)}</div>
        <div class="panel"><h2>Estado de las consultas</h2>${bars(bySt)}</div>
        <div class="panel"><h2>Propiedades con más consultas</h2>${top.length ? `<div class="bars">${top.map((t, i) => `<div class="bar"><a href="#propiedad-${t.p.id}">${esc(t.p.title)}</a><span class="t"><i class="${i === 0 ? 'hi' : ''}" style="width:${t.n / Math.max(1, top[0].n) * 100}%"></i></span><b>${t.n}</b></div>`).join('')}</div>` : '<p class="muted">Sin datos.</p>'}</div>
        <div class="panel"><h2>Perfil de los interesados</h2>${byTag.length ? bars(byTag) : '<p class="muted">Sin etiquetas en el período.</p>'}</div>
        <div class="panel"><h2>Seguimientos pendientes</h2>${due.length ? due.slice(0, 6).map(c => `<div class="stat"><a href="#mensajes" data-open="${c.id}">${esc(c.name)}</a><span class="${c.followUp < today ? 'down' : 'muted'}">${c.followUp < today ? 'Vencido ' : 'Hoy '}${esc(c.followUp.split('-').reverse().join('/'))}</span></div>`).join('') : '<p class="muted">No hay seguimientos para hoy.</p>'}</div>
      </section>
`;
    view.onclick = e => {
      const b = e.target.closest('[data-p]'); if (b) { ui.period = +b.dataset.p; render(); }
      const o = e.target.closest('[data-open]'); if (o) ui.msg.sel = +o.dataset.open;
    };
  }

  // ---------- Vista: listado de propiedades ----------
  const TYPES = ['Casa', 'Departamento', 'PH', 'Local', 'Oficina', 'Terreno'];
  const STATUSES = ['Publicada', 'Reservada', 'Vendida', 'Alquilada', 'Borrador'];
  const opt = (v, cur, label) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(label ?? v)}</option>`;
  function card(p) {
    const s = pstats(p);
    return `<a class="card" href="#propiedad-${p.id}">
      <div class="img">${p.photos[0] ? `<img src="${esc(photoSrc(p.photos[0]))}" alt="${esc(p.title)}" loading="lazy">` : ''}<div class="row"><span class="pill ${stClass(p.status)}">${esc(p.status)}</span><span class="pill">${esc(p.op)}</span></div></div>
      <div class="body"><span class="price">${money(p.price, p.cur)}</span><h3>${esc(p.title)}</h3>
      <span class="specs">${esc(p.barrio)} · ${p.area} m²${p.rooms ? ` · ${p.rooms} amb.` : ''}${p.baths ? ` · ${p.baths} baño${p.baths > 1 ? 's' : ''}` : ''}</span>
      <span class="specs">${s.views.toLocaleString('es-AR')} visitas · ${s.n} consultas · ${p.photos.length} fotos</span></div></a>`;
  }
  function vProps() {
    const f = ui.props;
    view.innerHTML = `
      <header class="ph"><div><h1>Propiedades</h1><p id="pcount"></p></div><a class="btn y" href="#publicar">${icon('plus')} Publicar propiedad</a></header>
      <div class="filters">
        <input id="pq" type="search" placeholder="Buscar por título, barrio o dirección" value="${esc(f.q)}" aria-label="Buscar">
        <select id="pop" aria-label="Operación"><option value="">Venta y alquiler</option>${['Venta', 'Alquiler'].map(v => opt(v, f.op)).join('')}</select>
        <select id="ptype" aria-label="Tipo"><option value="">Todos los tipos</option>${TYPES.map(v => opt(v, f.type)).join('')}</select>
        <select id="pst" aria-label="Estado"><option value="">Todos los estados</option>${STATUSES.map(v => opt(v, f.st)).join('')}</select>
        <select id="psort" aria-label="Ordenar">${[['reciente', 'Más recientes'], ['precio-asc', 'Menor precio'], ['precio-desc', 'Mayor precio'], ['visitas', 'Más visitas'], ['consultas', 'Más consultas']].map(([v, l]) => opt(v, f.sort, l)).join('')}</select>
      </div>
      <div class="cards" id="plist"></div>`;
    const list = () => {
      const q = f.q.trim().toLowerCase();
      let ps = db.props.filter(p => (!q || `${p.title} ${p.barrio} ${p.addr}`.toLowerCase().includes(q)) && (!f.op || p.op === f.op) && (!f.type || p.type === f.type) && (!f.st || p.status === f.st));
      const srt = { reciente: (a, b) => b.id - a.id, 'precio-asc': (a, b) => a.price - b.price, 'precio-desc': (a, b) => b.price - a.price, visitas: (a, b) => (b.views || 0) - (a.views || 0), consultas: (a, b) => propConvs(b).length - propConvs(a).length }[f.sort];
      ps.sort(srt);
      $('#pcount').textContent = `${ps.length} de ${db.props.length} propiedades`;
      $('#plist').innerHTML = ps.length ? ps.map(card).join('') : '<p class="empty">No hay propiedades con esos filtros.</p>';
    };
    view.oninput = e => {
      const k = { pq: 'q', pop: 'op', ptype: 'type', pst: 'st', psort: 'sort' }[e.target.id];
      if (k) { f[k] = e.target.value; list(); }
    };
    list();
  }

  // ---------- Vista: detalle de propiedad ----------
  function vProp(id) {
    const p = db.props.find(x => x.id === id);
    if (!p) { view.innerHTML = '<p class="empty">La propiedad no existe o fue eliminada. <a href="#propiedades">Volver al listado</a></p>'; return; }
    const s = pstats(p), g = globalConv(), sc = score(p, s, g), tp = tips(p, s, g);
    const convs = propConvs(p).sort((a, b) => lastAt(b) - lastAt(a));
    const stOpts = ['Publicada', 'Reservada', closedLabel(p.op), 'Borrador'];
    view.innerHTML = `
      <header class="ph"><div><a href="#propiedades" class="muted">← Propiedades</a><h1>${esc(p.title)}</h1><p>${esc(p.addr)}, ${esc(p.barrio)} · ${esc(p.type)} en ${esc(p.op.toLowerCase())}</p></div>
        <div class="row"><a class="btn ghost" href="#editar-${p.id}">Editar</a><button class="btn danger" data-act="del">Eliminar</button></div></header>
      <div class="detail">
        <div>
          ${p.photos.length ? `<div class="gal"><div class="slides" id="slides" tabindex="0" aria-label="Galería de fotos">${p.photos.map((ph, i) => `<img src="${esc(photoSrc(ph))}" alt="Foto ${i + 1} de ${esc(p.title)}">`).join('')}</div>
          ${p.photos.length > 1 ? '<button class="nav prev" data-go="-1" aria-label="Foto anterior">‹</button><button class="nav next" data-go="1" aria-label="Foto siguiente">›</button>' : ''}</div>
          <div class="thumbs">${p.photos.map((ph, i) => `<button data-th="${i}" class="${i ? '' : 'on'}" aria-label="Ver foto ${i + 1}"><img src="${esc(photoSrc(ph))}" alt=""></button>`).join('')}</div>` : '<div class="panel empty">Sin fotos. <a href="#editar-' + p.id + '">Agregar fotos</a></div>'}
          <div class="specgrid">
            <div><b>${money(p.price, p.cur)}</b><span>Precio</span></div>
            <div><b>${p.area} m²</b><span>Superficie</span></div>
            ${p.rooms ? `<div><b>${p.rooms}</b><span>Ambientes</span></div>` : ''}
            ${p.baths ? `<div><b>${p.baths}</b><span>Baños</span></div>` : ''}
            <div><b>${p.garage || 0}</b><span>Cocheras</span></div>
          </div>
          <h2>Descripción</h2><p style="white-space:pre-wrap">${esc(p.desc || 'Sin descripción.')}</p>
          ${p.amen?.length ? `<h2>Características</h2><div class="tags">${p.amen.map(a => `<span class="pill">${esc(a)}</span>`).join('')}</div>` : ''}
        </div>
        <aside class="grid" style="display:grid;gap:18px;align-content:start">
          <div class="panel"><label>Estado de la publicación<select id="pstatus">${stOpts.map(v => opt(v, p.status)).join('')}</select></label></div>
          <div class="panel"><h2>Rendimiento</h2>
            <div class="stat"><span>Puntaje</span><span class="score"><i><b style="width:${sc}%"></b></i><b>${sc}/100</b></span></div>
            <div class="stat"><span>Visitas</span><b>${s.views.toLocaleString('es-AR')}</b></div>
            <div class="stat"><span>Consultas</span><b>${s.n}</b></div>
            <div class="stat"><span>Conversión visita → consulta</span><b>${pct(s.conv)}</b></div>
            <div class="stat"><span>Promedio general</span><b>${pct(g)}</b></div>
            <div class="stat"><span>Precio por m²</span><b>${s.ppm ? money(s.ppm, p.cur) : '—'}</b></div>
            <div class="stat"><span>Promedio comparables</span><b>${s.zone ? money(s.zone, p.cur) : '—'} ${s.diff != null ? `<span class="${s.diff > 0 ? 'down' : 'up'}">(${s.diff > 0 ? '+' : ''}${Math.round(s.diff * 100)}%)</span>` : ''}</b></div>
            <div class="stat"><span>Días en el mercado</span><b>${p.publishedAt ? s.days : '—'}</b></div>
            <div class="stat"><span>Publicada el</span><b>${fmtDate(p.publishedAt)}</b></div>
          </div>
          <div class="panel"><h2>Difusión</h2>
            <div class="row"><button class="btn fb" data-act="fb">${icon('fb')} Publicar en Facebook</button><button class="btn wa" data-act="wa">${icon('wa')} Enviar por WhatsApp</button></div>
            ${(p.social || []).length ? `<div style="margin-top:12px">${p.social.slice().reverse().slice(0, 6).map(x => `<div class="stat"><span>${x.net === 'facebook' ? 'Facebook' : 'WhatsApp'} · ${esc(x.to || '')}</span><span class="muted">${fmtDate(x.at)}${x.url ? ` · <a href="${esc(x.url)}" target="_blank" rel="noopener">Ver post</a>` : ''}</span></div>`).join('')}</div>` : '<p class="muted" style="margin:10px 0 0">Todavía no se difundió.</p>'}
          </div>
          <div class="panel"><h2>Recomendaciones</h2>${tp.length ? `<ul class="tips">${tp.map(t => `<li>${esc(t)}</li>`).join('')}</ul>` : '<p class="muted">Sin alertas: la publicación rinde bien.</p>'}</div>
          <div class="panel"><h2>Consultas (${convs.length})</h2>${convs.length ? convs.slice(0, 8).map(c => `<div class="stat"><a href="#mensajes" data-open="${c.id}">${esc(c.name)}</a><span class="pill ${stClass(c.status)}">${esc(c.status)}</span></div>`).join('') : '<p class="muted">Todavía no recibió consultas.</p>'}</div>
        </aside>
      </div>`;
    if (ui.autoFb === p.id) { ui.autoFb = null; fbModal(p); }
    const sl = $('#slides');
    const go = i => { if (!sl) return; const n = p.photos.length; i = (i + n) % n; sl.scrollTo({ left: sl.clientWidth * i, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); };
    const cur = () => sl ? Math.round(sl.scrollLeft / sl.clientWidth) : 0;
    sl?.addEventListener('scroll', () => $$('.thumbs button').forEach((b, i) => b.classList.toggle('on', i === cur())));
    sl?.addEventListener('keydown', e => { if (e.key === 'ArrowRight') go(cur() + 1); if (e.key === 'ArrowLeft') go(cur() - 1); });
    view.onclick = e => {
      const t = e.target;
      if (t.closest('[data-go]')) go(cur() + +t.closest('[data-go]').dataset.go);
      if (t.closest('[data-th]')) go(+t.closest('[data-th]').dataset.th);
      if (t.closest('[data-open]')) ui.msg.sel = +t.closest('[data-open]').dataset.open;
      if (t.closest('[data-act=fb]')) fbModal(p);
      if (t.closest('[data-act=wa]')) waModal(p);
      if (t.closest('[data-act=del]')) confirmBox(`¿Eliminar "${p.title}"?`, 'Eliminar', async () => {
        try { await API.deleteProperty(p.id); } catch (err) { return toast(err.message); }
        db.props = db.props.filter(x => x.id !== p.id); toast('Propiedad eliminada'); location.hash = 'propiedades';
      });
    };
    view.onchange = async e => {
      if (e.target.id !== 'pstatus') return;
      const v = e.target.value;
      try { putProp((await API.setPropStatus(p.id, v)).property); toast('Estado actualizado: ' + v); render(); }
      catch (err) { toast(err.message); e.target.value = p.status; }
    };
  }

  // ---------- Vista: publicar / editar ----------
  const AMEN = ['Pileta', 'Parrilla', 'Balcón', 'Cochera', 'Seguridad 24h', 'Apto crédito', 'Apto mascotas', 'Amoblado', 'Aire acondicionado', 'Jardín'];
  const blank = () => ({ id: null, title: '', type: 'Departamento', op: 'Venta', price: '', cur: 'USD', barrio: '', addr: '', area: '', rooms: '', baths: '', garage: '', desc: '', amen: [], photos: [] });
  function readImg(file) {
    return new Promise((res, rej) => {
      const fr = new FileReader();
      fr.onload = () => {
        const im = new Image();
        im.onload = () => {
          const k = Math.min(1, 1280 / Math.max(im.width, im.height));
          const c = document.createElement('canvas'); c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
          c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
          res(c.toDataURL('image/jpeg', 0.8));
        };
        im.onerror = rej; im.src = fr.result;
      };
      fr.onerror = rej; fr.readAsDataURL(file);
    });
  }
  function vForm(id) {
    const p = id ? db.props.find(x => x.id === id) : null;
    if (id && !p) { view.innerHTML = '<p class="empty">La propiedad no existe. <a href="#propiedades">Volver</a></p>'; return; }
    if (!draft || draft.id !== (id || null)) draft = p ? JSON.parse(JSON.stringify(p)) : blank();
    const d = draft;
    const editingLive = p && p.status !== 'Borrador';
    const barrios = [...new Set(db.props.map(x => x.barrio))].sort();
    const inp = (k, label, type = 'text', extra = '') => `<label>${label}<input id="f-${k}" type="${type}" value="${esc(d[k])}" ${extra}></label>`;
    view.innerHTML = `
      <header class="ph"><div><h1>${p ? 'Editar propiedad' : 'Publicar propiedad'}</h1><p>${p ? esc(p.title) : 'Completá los datos, cargá las fotos y publicala.'}</p></div></header>
      <form class="form" id="pform" novalidate>
        <div>
          <fieldset><legend>Datos principales</legend><div class="fgrid">
            <div class="w">${inp('title', 'Título de la publicación', 'text', 'maxlength="90" placeholder="Ej.: Departamento 3 ambientes con balcón"')}</div>
            <label>Tipo<select id="f-type">${TYPES.map(v => opt(v, d.type)).join('')}</select></label>
            <label>Operación<select id="f-op">${['Venta', 'Alquiler'].map(v => opt(v, d.op)).join('')}</select></label>
            ${inp('price', 'Precio', 'number', 'min="0" step="any" inputmode="decimal"')}
            <label>Moneda<select id="f-cur">${['USD', 'ARS'].map(v => opt(v, d.cur)).join('')}</select></label>
          </div></fieldset>
          <fieldset><legend>Ubicación</legend><div class="fgrid">
            ${inp('barrio', 'Barrio / localidad', 'text', 'list="barrios"')}<datalist id="barrios">${barrios.map(b => `<option value="${esc(b)}">`).join('')}</datalist>
            ${inp('addr', 'Dirección')}
          </div></fieldset>
          <fieldset><legend>Superficie y ambientes</legend><div class="fgrid">
            ${inp('area', 'Superficie (m²)', 'number', 'min="0" inputmode="numeric"')}
            ${inp('rooms', 'Ambientes', 'number', 'min="0" inputmode="numeric"')}
            ${inp('baths', 'Baños', 'number', 'min="0" inputmode="numeric"')}
            ${inp('garage', 'Cocheras', 'number', 'min="0" inputmode="numeric"')}
          </div></fieldset>
          <fieldset><legend>Descripción y características</legend>
            <label>Descripción<textarea id="f-desc" rows="6" placeholder="Ubicación, estado, orientación, servicios cercanos…">${esc(d.desc)}</textarea></label>
            <div class="checks" style="margin-top:12px">${AMEN.map(a => `<label><input type="checkbox" data-amen="${esc(a)}" ${d.amen.includes(a) ? 'checked' : ''}> ${esc(a)}</label>`).join('')}</div>
          </fieldset>
          <fieldset><legend>Fotos</legend>
            <label class="drop" id="drop" tabindex="0">Arrastrá las fotos acá o hacé clic para elegirlas<br><small>JPG, PNG o WebP. La primera es la portada.</small><input id="f-files" type="file" accept="image/*" multiple></label>
            <div class="photos" id="photos"></div>
          </fieldset>
        </div>
        <aside class="sticky" style="display:grid;gap:14px">
          <h2>Vista previa</h2><div id="preview"></div>
          <label class="checks" style="display:flex"><label><input type="checkbox" id="f-tofb" ${ui.toFb !== false ? 'checked' : ''}> Publicar también en Facebook</label></label>
          ${editingLive ? '<button class="btn y" data-save="keep">Guardar cambios</button>'
            : '<button class="btn y" data-save="pub">Publicar</button><button class="btn ghost" data-save="draft">Guardar borrador</button>'}
          <button type="button" class="btn ghost" data-act="cancel">Descartar cambios</button>
        </aside>
      </form>`;
    const preview = () => {
      $('#preview').innerHTML = card({ ...d, id: d.id || 0, price: +d.price || 0, area: +d.area || 0, rooms: +d.rooms || 0, baths: +d.baths || 0, status: d.status || 'Borrador', views: d.views || 0, title: d.title || 'Título de la publicación', barrio: d.barrio || 'Barrio' }).replace(/^<a /, '<div ').replace(/<\/a>$/, '</div>');
    };
    const photos = () => {
      $('#photos').innerHTML = d.photos.map((ph, i) => `<figure><img src="${esc(photoSrc(ph))}" alt="Foto ${i + 1}">${i === 0 ? '<span class="pill cover">Portada</span>' : ''}
        <figcaption><button type="button" data-ph="left" data-i="${i}" aria-label="Mover a la izquierda">‹</button><button type="button" data-ph="cover" data-i="${i}" aria-label="Usar como portada">★</button><button type="button" data-ph="right" data-i="${i}" aria-label="Mover a la derecha">›</button><button type="button" data-ph="del" data-i="${i}" aria-label="Quitar foto">×</button></figcaption></figure>`).join('');
      preview();
    };
    const addFiles = async files => {
      const imgs = [...files].filter(f => f.type.startsWith('image/'));
      if (!imgs.length) return;
      toast(`Procesando ${imgs.length} foto${imgs.length > 1 ? 's' : ''}…`);
      for (const f of imgs) { try { d.photos.push(await readImg(f)); } catch (e) { toast('No se pudo leer ' + f.name); } }
      photos();
    };
    view.oninput = e => {
      const t = e.target;
      if (t.id === 'f-tofb') { ui.toFb = t.checked; return; }
      if (t.id?.startsWith('f-') && t.type !== 'file') { d[t.id.slice(2)] = t.value; preview(); }
      if (t.dataset.amen) { d.amen = $$('[data-amen]').filter(c => c.checked).map(c => c.dataset.amen); }
    };
    view.onchange = e => { if (e.target.id === 'f-files') { addFiles(e.target.files); e.target.value = ''; } };
    const drop = $('#drop');
    drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('over'));
    drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); addFiles(e.dataTransfer.files); });
    drop.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('#f-files').click(); } });
    let mode = 'pub';
    view.onclick = e => {
      const b = e.target.closest('[data-ph]');
      if (b) {
        const i = +b.dataset.i, a = d.photos;
        if (b.dataset.ph === 'del') a.splice(i, 1);
        if (b.dataset.ph === 'cover') a.unshift(...a.splice(i, 1));
        if (b.dataset.ph === 'left' && i > 0) [a[i - 1], a[i]] = [a[i], a[i - 1]];
        if (b.dataset.ph === 'right' && i < a.length - 1) [a[i + 1], a[i]] = [a[i], a[i + 1]];
        photos();
      }
      const s = e.target.closest('[data-save]'); if (s) mode = s.dataset.save;
      if (e.target.closest('[data-act=cancel]')) { draft = null; location.hash = p ? 'propiedad-' + p.id : 'propiedades'; }
    };
    view.onsubmit = async e => {
      e.preventDefault();
      const miss = [];
      if (!d.title.trim()) miss.push('título');
      if (!(+d.price > 0)) miss.push('precio');
      if (!d.barrio.trim()) miss.push('barrio');
      if (!(+d.area > 0)) miss.push('superficie');
      if (mode !== 'draft' && !d.photos.length) miss.push('al menos una foto');
      if (miss.length) { toast('Falta completar: ' + miss.join(', ')); return; }
      const rec = { ...d, title: d.title.trim(), barrio: d.barrio.trim(), price: +d.price, area: +d.area, rooms: +d.rooms || 0, baths: +d.baths || 0, garage: +d.garage || 0 };
      if (p) {
        rec.views = p.views; rec.publishedAt = p.publishedAt; rec.closedAt = p.closedAt;
        rec.status = mode === 'keep' ? p.status : mode === 'pub' ? 'Publicada' : 'Borrador';
      } else {
        rec.views = 0; rec.closedAt = null;
        rec.status = mode === 'pub' ? 'Publicada' : 'Borrador';
      }
      if (rec.status === 'Publicada' && !rec.publishedAt) rec.publishedAt = new Date().toISOString();
      const btns = $$('[data-save]'); btns.forEach(b => b.disabled = true);
      toast('Guardando…');
      try {
        if (!p) delete rec.id;
        rec.id = putProp((await API.saveProperty(rec)).property).id;
      } catch (err) { toast(err.message); btns.forEach(b => b.disabled = false); return; }
      draft = null;
      toast(mode === 'pub' ? 'Propiedad publicada' : mode === 'draft' ? 'Borrador guardado' : 'Cambios guardados');
      if (rec.status === 'Publicada' && ui.toFb !== false && (mode === 'pub' || !p)) ui.autoFb = rec.id;
      location.hash = 'propiedad-' + rec.id;
    };
    photos();
  }

  // ---------- Vista: análisis ----------
  function vAnalysis() {
    const g = globalConv();
    const rows = db.props.map(p => { const s = pstats(p); return { p, s, sc: score(p, s, g), tp: tips(p, s, g) }; });
    const { sort, dir } = ui.an;
    const key = { title: r => r.p.title, status: r => r.p.status, views: r => r.s.views, n: r => r.s.n, conv: r => r.s.conv, ppm: r => r.s.ppm, diff: r => r.s.diff ?? -9, days: r => r.s.days, score: r => r.sc }[sort];
    rows.sort((a, b) => { const x = key(a), y = key(b); return (typeof x === 'string' ? x.localeCompare(y) : x - y) * dir; });

    const sale = db.props.filter(p => p.op === 'Venta' && p.cur === 'USD' && p.area && p.type !== 'Terreno');
    const byB = {}; sale.forEach(p => (byB[p.barrio] ||= []).push(p.price / p.area));
    const ppmB = Object.entries(byB).map(([b, a]) => [b, Math.round(avg(a))]).sort((a, b) => b[1] - a[1]);
    const mx = Math.max(1, ...ppmB.map(r => r[1]));
    const byT = {}; db.props.filter(p => p.publishedAt).forEach(p => (byT[p.type] ||= []).push(daysBetween(p.publishedAt, p.closedAt || Date.now())));
    const dT = Object.entries(byT).map(([t, a]) => [t, Math.round(avg(a))]).sort((a, b) => b[1] - a[1]);
    const mxT = Math.max(1, ...dT.map(r => r[1]));
    const stock = STATUSES.map(s => [s, db.props.filter(p => p.status === s).length]).filter(r => r[1]);
    const alerts = rows.filter(r => r.p.status === 'Publicada' && r.tp.length).sort((a, b) => a.sc - b.sc).slice(0, 5);
    const best = rows.filter(r => r.p.status !== 'Borrador').sort((a, b) => b.sc - a.sc)[0];
    const th = (k, l, n) => `<th class="${n ? 'n' : ''}" aria-sort="${sort === k ? (dir > 0 ? 'ascending' : 'descending') : 'none'}"><button data-sort="${k}">${l}${sort === k ? (dir > 0 ? ' ↑' : ' ↓') : ''}</button></th>`;

    view.innerHTML = `
      <header class="ph"><div><h1>${best ? `${esc(best.p.title)} es la publicación con mejor rendimiento` : 'Análisis de propiedades'}</h1>
        <p>Conversión promedio de visita a consulta: <b>${pct(g)}</b>. ${alerts.length} publicaciones activas necesitan atención.</p></div>
        <button class="btn ghost" data-act="csv">Copiar tabla como CSV</button></header>
      <section class="grid2" style="margin-bottom:18px">
        <div class="panel"><h2>Precio promedio por m² en venta (US$)</h2><div class="bars">${ppmB.map((r, i) => `<div class="bar"><span>${esc(r[0])}</span><span class="t"><i class="${i === 0 ? 'hi' : ''}" style="width:${r[1] / mx * 100}%"></i></span><b>${r[1].toLocaleString('es-AR')}</b></div>`).join('')}</div></div>
        <div class="panel"><h2>Días promedio en el mercado por tipo</h2><div class="bars">${dT.map(r => `<div class="bar"><span>${esc(r[0])}</span><span class="t"><i style="width:${r[1] / mxT * 100}%"></i></span><b>${r[1]}</b></div>`).join('')}</div></div>
        <div class="panel"><h2>Cartera por estado</h2><div class="bars">${stock.map(r => `<div class="bar"><span>${esc(r[0])}</span><span class="t"><i style="width:${r[1] / db.props.length * 100}%"></i></span><b>${r[1]}</b></div>`).join('')}</div></div>
        <div class="panel"><h2>Requieren atención</h2>${alerts.length ? `<ul class="tips">${alerts.map(r => `<li><a href="#propiedad-${r.p.id}"><b>${esc(r.p.title)}</b></a><br>${esc(r.tp[0])}</li>`).join('')}</ul>` : '<p class="muted">Todo en orden.</p>'}</div>
      </section>
      <div class="panel scroll"><table class="stack">
        <thead><tr>${th('title', 'Propiedad')}${th('status', 'Estado')}${th('views', 'Visitas', 1)}${th('n', 'Consultas', 1)}${th('conv', 'Conversión', 1)}${th('ppm', 'Precio/m²', 1)}${th('diff', 'vs. comparables', 1)}${th('days', 'Días', 1)}${th('score', 'Puntaje', 1)}</tr></thead>
        <tbody>${rows.map(r => `<tr><td><a href="#propiedad-${r.p.id}">${esc(r.p.title)}</a><br><small class="muted">${esc(r.p.barrio)} · ${esc(r.p.op)}</small></td><td><span class="pill ${stClass(r.p.status)}">${esc(r.p.status)}</span></td>
          <td class="n">${r.s.views.toLocaleString('es-AR')}</td><td class="n">${r.s.n}</td><td class="n">${pct(r.s.conv)}</td><td class="n">${r.s.ppm ? money(r.s.ppm, r.p.cur) : '—'}</td>
          <td class="n">${r.s.diff == null ? '—' : `<span class="${r.s.diff > 0.05 ? 'down' : r.s.diff < -0.05 ? 'up' : ''}">${r.s.diff > 0 ? '+' : ''}${Math.round(r.s.diff * 100)}%</span>`}</td>
          <td class="n">${r.p.publishedAt ? r.s.days : '—'}</td><td class="n"><span class="score"><i><b style="width:${r.sc}%"></b></i>${r.sc}</span></td></tr>`).join('')}</tbody></table></div>
      <p class="sample">El puntaje es una heurística: combina conversión relativa, precio por m² frente a comparables, cantidad de fotos, días publicada y calidad de la descripción.</p>`;
    view.onclick = e => {
      const b = e.target.closest('[data-sort]');
      if (b) { const k = b.dataset.sort; ui.an.dir = ui.an.sort === k ? -ui.an.dir : -1; ui.an.sort = k; render(); }
      if (e.target.closest('[data-act=csv]')) {
        const q = v => `"${String(v).replace(/"/g, '""')}"`;
        const csv = [['Propiedad', 'Barrio', 'Operación', 'Estado', 'Visitas', 'Consultas', 'Conversión', 'Precio/m²', 'Moneda', 'Dif. comparables %', 'Días', 'Puntaje'].map(q).join(','),
          ...rows.map(r => [r.p.title, r.p.barrio, r.p.op, r.p.status, r.s.views, r.s.n, (r.s.conv * 100).toFixed(2), Math.round(r.s.ppm), r.p.cur, r.s.diff == null ? '' : Math.round(r.s.diff * 100), r.s.days, r.sc].map(q).join(','))].join('\n');
        navigator.clipboard.writeText(csv).then(() => toast('Tabla copiada como CSV'), () => toast('El navegador no permitió copiar al portapapeles'));
      }
    };
  }

  // ---------- Vista: mensajes ----------
  const TEMPLATES = [
    ['Saludo', 'Hola {nombre}, gracias por tu consulta sobre {propiedad}. '],
    ['Disponible', 'Hola {nombre}, la propiedad sigue disponible. ¿Qué día y horario te queda cómodo para visitarla?'],
    ['Visita', 'Te confirmo la visita a {propiedad}. Te espero en {direccion}.'],
    ['Requisitos', 'Para avanzar necesitamos: DNI, recibos de sueldo de los últimos 3 meses y garantía.'],
    ['Cierre', '¡Gracias {nombre}! Cualquier otra consulta, quedo a disposición.'],
  ];
  const CONV_ST = ['Nuevo', 'Respondido', 'En seguimiento', 'Cerrado'];
  function vMsgs() {
    const f = ui.msg;
    view.innerHTML = `
      <header class="ph"><div><h1>Mensajes</h1><p id="mcount"></p></div><button class="btn y" data-act="newc">${icon('plus')} Registrar consulta</button></header>
      <div class="filters">
        <input id="mq" type="search" placeholder="Buscar por nombre, email, mensaje o propiedad" value="${esc(f.q)}" aria-label="Buscar">
        <select id="mst" aria-label="Estado"><option value="">Todos los estados</option>${CONV_ST.map(v => opt(v, f.st)).join('')}${opt('vencido', f.st, 'Seguimiento vencido')}${opt('destacado', f.st, 'Destacados')}${opt('noleido', f.st, 'No leídos')}</select>
        <select id="mtag" aria-label="Etiqueta"><option value="">Todas las etiquetas</option>${allTags().map(v => opt(v, f.tag)).join('')}</select>
        <select id="mch" aria-label="Canal"><option value="">Todos los canales</option>${['Web', 'WhatsApp', 'Email', 'Portal', 'Teléfono'].map(v => opt(v, f.ch)).join('')}</select>
      </div>
      <div class="inbox" id="inbox"><ul class="clist" id="clist"></ul><section class="conv" id="conv"></section></div>`;
    listMsgs(); convPane();

    view.oninput = e => {
      const k = { mq: 'q', mst: 'st', mtag: 'tag', mch: 'ch' }[e.target.id];
      if (k) { f[k] = e.target.value; listMsgs(); }
    };
    view.onclick = e => {
      const t = e.target, sel = db.convs.find(c => c.id === f.sel);
      const it = t.closest('[data-c]');
      if (it) { f.sel = +it.dataset.c; listMsgs(); convPane(); $('#reply')?.focus({ preventScroll: true }); return; }
      if (t.closest('[data-act=newc]')) return newConv();
      if (t.closest('[data-act=back]')) { f.sel = null; listMsgs(); convPane(); return; }
      if (!sel) return;
      const a = t.closest('[data-act]')?.dataset.act;
      const tpl = t.closest('[data-tpl]');
      if (tpl) {
        const p = db.props.find(x => x.id === sel.pid);
        const txt = TEMPLATES[+tpl.dataset.tpl][1].replace(/\{nombre\}/g, sel.name.split(' ')[0]).replace(/\{propiedad\}/g, p ? p.title.toLowerCase() : 'la propiedad').replace(/\{direccion\}/g, p ? p.addr : '');
        const r = $('#reply'); r.value = (r.value ? r.value.trimEnd() + ' ' : '') + txt; r.focus();
      }
      if (a === 'star') { persistConv(sel, { starred: !sel.starred }); listMsgs(); convPane(); }
      if (a === 'unread') { persistConv(sel, { unread: true }); f.sel = null; render(); }
      if (a === 'untag') { persistConv(sel, { tags: sel.tags.filter(x => x !== t.closest('[data-tag]').dataset.tag) }); listMsgs(); convPane(); }
      if (a === 'addtag') addTag(sel);
      if (a === 'delc') confirmBox(`¿Eliminar la conversación con ${sel.name}?`, 'Eliminar', async () => {
        try { await API.deleteConv(sel.id); } catch (err) { return toast(err.message); }
        db.convs = db.convs.filter(c => c !== sel); f.sel = null; render(); });
    };
    view.onkeydown = e => {
      const sel = db.convs.find(c => c.id === f.sel);
      if (e.target.id === 'tagin' && e.key === 'Enter') { e.preventDefault(); addTag(sel); }
      if (e.target.id === 'reply' && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); $('#rform').requestSubmit(); }
      if (e.target.closest('#clist') && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        e.preventDefault(); const bs = $$('#clist button'); const i = bs.indexOf(document.activeElement);
        bs[Math.max(0, Math.min(bs.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus();
      }
    };
    view.onchange = e => {
      const sel = db.convs.find(c => c.id === f.sel); if (!sel) return;
      const id = e.target.id;
      if (id === 'cst') { persistConv(sel, e.target.value === 'Cerrado' ? { status: 'Cerrado', followUp: '' } : { status: e.target.value }); listMsgs(); convPane(); toast('Estado: ' + sel.status); }
      if (id === 'cfu') { const v = e.target.value; persistConv(sel, v && sel.status !== 'Cerrado' ? { followUp: v, status: 'En seguimiento' } : { followUp: v }); listMsgs(); convPane(); toast(sel.followUp ? 'Seguimiento agendado' : 'Seguimiento quitado'); }
      if (id === 'cnotes') { persistConv(sel, { notes: e.target.value }); toast('Nota guardada'); }
    };
    view.onsubmit = async e => {
      if (e.target.id !== 'rform') return;
      e.preventDefault();
      const sel = db.convs.find(c => c.id === f.sel), r = $('#reply'), text = r.value.trim();
      if (!sel || !text) return;
      const viaWa = sel.channel === 'WhatsApp' && sel.phone;
      const btn = $('#rform [data-send]');
      btn.disabled = true; btn.textContent = 'Enviando…';
      try {
        const r2 = await API.replyConv(sel.id, text);
        putConv(r2.conversation); listMsgs(); convPane();
        toast(r2.sent ? 'Mensaje enviado por WhatsApp' : 'Respuesta registrada en la conversación');
      } catch (err) { toast(err.message); btn.disabled = false; btn.textContent = viaWa ? 'Enviar por WhatsApp' : 'Registrar respuesta'; }
    };
  }
  function addTag(sel) {
    const i = $('#tagin'); const v = i?.value.trim();
    if (!sel || !v) return;
    if (!db.tagset.includes(v)) db.tagset.push(v);
    if (!sel.tags.includes(v)) persistConv(sel, { tags: [...sel.tags, v] });
    listMsgs(); convPane(); $('#tagin')?.focus();
  }
  function filtered() {
    const f = ui.msg, q = f.q.trim().toLowerCase(), today = localDate();
    return db.convs.filter(c => {
      if (f.st === 'vencido') { if (!(c.followUp && c.followUp <= today && c.status !== 'Cerrado')) return false; }
      else if (f.st === 'destacado') { if (!c.starred) return false; }
      else if (f.st === 'noleido') { if (!c.unread) return false; }
      else if (f.st && c.status !== f.st) return false;
      if (f.tag && !c.tags.includes(f.tag)) return false;
      if (f.ch && c.channel !== f.ch) return false;
      if (q) { const p = db.props.find(x => x.id === c.pid); if (!`${c.name} ${c.email} ${p?.title || ''} ${c.msgs.map(m => m.text).join(' ')}`.toLowerCase().includes(q)) return false; }
      return true;
    }).sort((a, b) => lastAt(b) - lastAt(a));
  }
  function listMsgs() {
    const f = ui.msg, list = filtered();
    $('#mcount').textContent = `${list.length} conversaciones · ${db.convs.filter(c => c.unread).length} sin leer`;
    $('#clist').innerHTML = list.length ? list.map(c => {
      const p = db.props.find(x => x.id === c.pid), last = c.msgs[c.msgs.length - 1];
      return `<li><button data-c="${c.id}" class="${c.id === f.sel ? 'on' : ''} ${c.unread ? 'unread' : ''}">
        <span class="top"><b>${c.starred ? '★ ' : ''}${esc(c.name)}</b><small class="muted">${fmtTime(last.at)}</small></span>
        <p>${last.from === 'agente' ? 'Vos: ' : ''}${esc(last.text)}</p>
        <span class="row" style="gap:4px"><span class="pill ${stClass(c.status)}">${esc(c.status)}</span><span class="pill">${esc(c.channel)}</span>${c.tags.slice(0, 2).map(t => tagHTML(t)).join('')}</span>
        <small class="muted">${esc(p ? p.title : c.pid ? 'Propiedad eliminada' : 'Sin propiedad vinculada')}</small></button></li>`;
    }).join('') : '<li class="empty">No hay conversaciones con esos filtros.</li>';
    const unread = db.convs.filter(c => c.unread).length;
    $('#unread').textContent = unread || ''; $('#unread').hidden = !unread;
  }
  function convPane() {
    const f = ui.msg, c = db.convs.find(x => x.id === f.sel);
    $('#inbox').classList.toggle('open', !!c);
    if (!c) { $('#conv').innerHTML = '<p class="empty" style="grid-column:1/-1">Elegí una conversación para leerla y responder.</p>'; return; }
    if (c.unread) { persistConv(c, { unread: false }); listMsgs(); }
    const p = db.props.find(x => x.id === c.pid);
    const firstA = c.msgs.find(m => m.from === 'agente');
    const rt = firstA ? (new Date(firstA.at) - new Date(c.msgs[0].at)) / 36e5 : null;
    $('#conv').innerHTML = `
      <div class="thread">
        <div class="thead"><div class="row"><button class="btn ghost sm back" data-act="back">← Volver</button><h2 style="margin:0">${esc(c.name)}</h2><span class="pill">${esc(c.channel)}</span></div>
          <div class="row"><button class="star ${c.starred ? 'on' : ''}" data-act="star" aria-pressed="${c.starred}" aria-label="Destacar">★</button>
          <select id="cst" aria-label="Estado de la conversación" style="width:auto">${CONV_ST.map(v => opt(v, c.status)).join('')}</select></div></div>
        <div class="msgs" id="msgs">${c.msgs.map(m => `<div class="msg ${m.from}">${esc(m.text)}<small>${m.from === 'agente' ? 'Agente' : esc(c.name.split(' ')[0])} · ${fmtTime(m.at)}</small></div>`).join('')}</div>
        <form class="reply" id="rform">
          <div class="chips">${TEMPLATES.map((t, i) => `<button type="button" data-tpl="${i}">${esc(t[0])}</button>`).join('')}</div>
          <textarea id="reply" rows="3" placeholder="Escribí una respuesta… (Ctrl + Enter para enviar)" aria-label="Respuesta"></textarea>
          <div class="row" style="justify-content:space-between"><div class="row"><button type="button" class="btn ghost sm" data-act="unread">Marcar como no leído</button><button type="button" class="btn danger sm" data-act="delc">Eliminar</button></div><button class="btn ${c.channel === 'WhatsApp' ? 'wa' : ''}" data-send>${c.channel === 'WhatsApp' && c.phone ? 'Enviar por WhatsApp' : 'Registrar respuesta'}</button></div>
        </form>
      </div>
      <aside class="cside">
        <div><h3>Contacto</h3><div>${esc(c.email)}</div><div>${esc(c.phone)}</div><small class="muted">Consulta del ${fmtDate(c.at)}${rt != null ? ` · primera respuesta en ${rt < 1 ? Math.round(rt * 60) + ' min' : rt.toFixed(1).replace('.', ',') + ' h'}` : ' · sin responder'}</small></div>
        <div><h3>Propiedad</h3>${p ? `<a href="#propiedad-${p.id}" style="display:grid;gap:6px;text-decoration:none">${p.photos[0] ? `<img src="${esc(photoSrc(p.photos[0]))}" alt="" style="width:100%;border-radius:8px;aspect-ratio:16/10;object-fit:cover">` : ''}<b>${esc(p.title)}</b><span class="muted">${money(p.price, p.cur)} · ${esc(p.barrio)}</span></a>` : `<span class="muted">${c.pid ? 'Propiedad eliminada' : 'Sin propiedad vinculada'}</span>`}</div>
        <div><h3>Etiquetas</h3><div class="tags" style="margin-bottom:8px">${c.tags.map(t => tagHTML(t, 1)).join('') || '<span class="muted">Sin etiquetas</span>'}</div>
          <div class="row" style="flex-wrap:nowrap"><input id="tagin" list="taglist" placeholder="Nueva etiqueta" aria-label="Nueva etiqueta"><datalist id="taglist">${allTags().filter(t => !c.tags.includes(t)).map(t => `<option value="${esc(t)}">`).join('')}</datalist><button class="btn sm" data-act="addtag">Añadir</button></div></div>
        <label>Próximo seguimiento<input id="cfu" type="date" value="${esc(c.followUp)}"></label>
        <label>Notas internas<textarea id="cnotes" rows="4" placeholder="Solo las ve el equipo">${esc(c.notes)}</textarea></label>
      </aside>`;
    const m = $('#msgs'); m.scrollTop = m.scrollHeight;
  }
  function newConv() {
    const ps = db.props.filter(p => p.status !== 'Borrador');
    modal(`<h2>Registrar consulta</h2>
      <form id="ncf" class="fgrid" novalidate>
        <label class="w">Nombre y apellido<input id="nc-name" required></label>
        <label>Email<input id="nc-email" type="email"></label>
        <label>Teléfono<input id="nc-phone" type="tel"></label>
        <label>Canal<select id="nc-ch">${['Teléfono', 'WhatsApp', 'Email', 'Web', 'Portal'].map(v => opt(v, 'Teléfono')).join('')}</select></label>
        <label>Propiedad<select id="nc-pid">${ps.map(p => opt(String(p.id), '', p.title)).join('')}</select></label>
        <label class="w">Mensaje<textarea id="nc-msg" rows="3"></textarea></label>
        <div class="row w"><button class="btn y">Guardar</button><button type="button" class="btn ghost" data-close>Cancelar</button></div>
      </form>`, (m, close) => {
      $('#ncf', m).onsubmit = async e => {
        e.preventDefault();
        const g = id => $('#' + id, m).value.trim();
        if (!g('nc-name') || !g('nc-msg')) { toast('Completá el nombre y el mensaje'); return; }
        try {
          const c = putConv((await API.createConv({ name: g('nc-name'), email: g('nc-email'), phone: g('nc-phone'), channel: g('nc-ch'), pid: +g('nc-pid') || null, text: g('nc-msg') })).conversation);
          close(); ui.msg.sel = c.id; render(); toast('Consulta registrada');
        } catch (err) { toast(err.message); }
      };
    });
  }

  // ---------- Difusión: Facebook y WhatsApp ----------
  // Número en formato internacional para WhatsApp. Heurística para Argentina: 10 dígitos -> 549 + número.
  function waNumber(raw) {
    let d = String(raw || '').replace(/\D/g, '');
    if (d.startsWith('0')) d = d.slice(1);
    if (d.length === 10) d = '549' + d;
    return d;
  }
  function socialCopy(p) {
    const specs = [`${p.area} m²`, p.rooms && `${p.rooms} ambientes`, p.baths && `${p.baths} baño${p.baths > 1 ? 's' : ''}`, p.garage && `${p.garage} cochera${p.garage > 1 ? 's' : ''}`].filter(Boolean).join(' · ');
    return `${p.type.toUpperCase()} EN ${p.op.toUpperCase()} · ${p.barrio}\n${p.title}\n\nPrecio: ${money(p.price, p.cur)}\n${specs}\n${p.amen?.length ? p.amen.join(' · ') + '\n' : ''}\n${p.desc || ''}\n\nConsultanos por mensaje privado o por WhatsApp.`.replace(/\n{3,}/g, '\n\n').trim();
  }
  const pageName = () => API.user?.facebook?.pages.find(x => x.id === API.user.facebook.pageId)?.name || 'tu página';
  function fbModal(p) {
    if (!p.photos.length && !p.desc) return toast('Agregá fotos o descripción antes de publicar.');
    modal(`<h2>Publicar en Facebook</h2>
      <p class="muted" style="margin:0">Se publicará en <b>${esc(pageName())}</b>. <a href="#conexiones" data-close>Cambiar página</a></p>
      <label>Texto de la publicación<textarea id="fbmsg" rows="9">${esc(socialCopy(p))}</textarea></label>
      <div><b style="font-size:14px">Fotos (máximo 10)</b><div class="photos pick">${p.photos.map((ph, i) => `<label><input type="checkbox" data-pi="${i}" ${i < 10 ? 'checked' : ''}><img src="${esc(photoSrc(ph))}" alt="Foto ${i + 1}"></label>`).join('')}</div></div>
      <div class="row"><button class="btn fb" id="fbgo">${icon('fb')} Publicar ahora</button><button class="btn ghost" data-close>Cancelar</button></div>`, (m, close) => {
      $('#fbgo', m).onclick = async () => {
        const sel = $$('[data-pi]', m).filter(c => c.checked).map(c => p.photos[+c.dataset.pi]);
        if (sel.length > 10) return toast('Facebook admite hasta 10 fotos por publicación en esta integración.');
        const b = $('#fbgo', m); b.disabled = true; b.textContent = 'Publicando…';
        try {
          const r = await API.publishPropertyFacebook(p.id, { message: $('#fbmsg', m).value, photos: sel });
          putProp(r.property); close(); render(); toast('Publicado en Facebook en ' + r.page);
        } catch (err) {
          toast(err.message); b.disabled = false; b.innerHTML = icon('fb') + ' Publicar ahora';
          if (err.code === 'FB_NOT_CONNECTED') { close(); boot(); }
        }
      };
    });
  }
  function waModal(p) {
    const contacts = db.convs.filter(c => c.phone).sort((a, b) => lastAt(b) - lastAt(a));
    const short = `${p.title}\n${p.barrio} · ${money(p.price, p.cur)}\n${p.area} m²${p.rooms ? ` · ${p.rooms} amb.` : ''}\n\n¿Te interesa coordinar una visita?`;
    modal(`<h2>Enviar por WhatsApp</h2>
      <label>Contacto<select id="wac"><option value="">Escribir un número…</option>${contacts.map(c => `<option value="${c.id}">${esc(c.name)} · ${esc(c.phone)}</option>`).join('')}</select></label>
      <label>Número con código de país<input id="wanum" type="tel" inputmode="tel" placeholder="5491122334455"></label>
      <label>Mensaje<textarea id="watext" rows="6">${esc(short)}</textarea></label>
      ${p.photos.length ? '<div class="checks"><label><input type="checkbox" id="waimg" checked> Adjuntar la foto de portada</label></div>' : ''}
      <p class="sample" style="margin:0">WhatsApp solo permite mensajes libres dentro de las 24 h posteriores al último mensaje del cliente; fuera de esa ventana hace falta una plantilla aprobada.</p>
      <div class="row"><button class="btn wa" id="wago">${icon('wa')} Enviar</button><button class="btn ghost" data-close>Cancelar</button></div>`, (m, close) => {
      $('#wac', m).onchange = e => { const c = db.convs.find(x => x.id === +e.target.value); $('#wanum', m).value = c ? waNumber(c.phone) : ''; };
      $('#wago', m).onclick = async () => {
        const to = waNumber($('#wanum', m).value), text = $('#watext', m).value.trim();
        if (to.length < 11) return toast('Ingresá el número completo con código de país.');
        const b = $('#wago', m); b.disabled = true; b.textContent = 'Enviando…';
        try {
          const r = await API.sendPropertyWhatsApp(p.id, { to, text, includePhoto: !!$('#waimg', m)?.checked, conversationId: +$('#wac', m).value || null });
          putProp(r.property); putConv(r.conversation); close(); render(); toast('Enviado por WhatsApp');
        } catch (err) { toast(err.message); b.disabled = false; b.innerHTML = icon('wa') + ' Enviar'; }
      };
    });
  }

  // Sincronización incremental con el servidor: trae conversaciones nuevas o modificadas
  // (por ejemplo, mensajes de WhatsApp que llegaron por el webhook).
  async function pollInbox() {
    try {
      const r = await API.syncConvs(db.since);
      db.since = r.serverTime;
      let incoming = 0;
      for (const c of r.convs) {
        const ex = db.convs.find(x => x.id === c.id);
        incoming += c.msgs.filter(m => m.from === 'cliente').length - (ex ? ex.msgs.filter(m => m.from === 'cliente').length : 0);
        putConv(c);
      }
      if (!r.convs.length) return;
      if (incoming > 0) toast(`${incoming} mensaje${incoming > 1 ? 's' : ''} nuevo${incoming > 1 ? 's' : ''}`);
      if (parse()[0] === 'mensajes') { listMsgs(); if (!document.activeElement?.matches('#reply,#cnotes,#tagin')) convPane(); }
      else { const u = db.convs.filter(c => c.unread).length; $('#unread').textContent = u || ''; $('#unread').hidden = !u; }
    } catch (e) { if (e.status === 401 || e.status === 403) boot(); }
  }

  // ---------- Vista: conexiones ----------
  function vConn() {
    const u = API.user, fb = u.facebook, wa = u.whatsapp || {}, role = u.org.role, admin = ['owner', 'admin'].includes(role);
    const ROLES = { owner: 'Dueño', admin: 'Administrador', agent: 'Agente' };
    view.innerHTML = `
      <header class="ph"><div><h1>Configuración</h1><p>Tu inmobiliaria, tu equipo, tus cuentas e integraciones.</p></div></header>
      <section class="grid2">
        <div class="panel"><h2>Inmobiliaria</h2>
          <form id="orgf" class="row" style="flex-wrap:nowrap"><input id="orgname" value="${esc(u.org.name)}" aria-label="Nombre de la inmobiliaria" maxlength="120" ${admin ? '' : 'disabled'}>${admin ? '<button class="btn">Guardar</button>' : ''}</form>
          <div class="stat"><span>Tu rol</span><b>${ROLES[role] || esc(role)}</b></div>
          <h3 style="margin-top:12px">API pública para tu sitio web</h3>
          <p class="muted" style="margin:4px 0">Propiedades publicadas (JSON):</p><code>${esc(location.origin)}/api/public/${esc(u.org.slug)}/properties</code>
          <p class="muted" style="margin:8px 0 4px">Formulario de consultas:</p><code>POST ${esc(location.origin)}/api/public/${esc(u.org.slug)}/inquiries</code>
        </div>
        <div class="panel"><h2>Equipo</h2><div id="team"><p class="muted">Cargando…</p></div>
          ${admin ? `<form id="invf" class="row" style="margin-top:12px"><input id="invemail" type="email" placeholder="email@ejemplo.com" aria-label="Email de la persona a invitar" style="flex:2 1 200px;width:auto" required>
            <select id="invrole" aria-label="Rol" style="flex:1 1 130px;width:auto"><option value="agent">Agente</option><option value="admin">Administrador</option></select>
            <button class="btn y">Invitar</button></form>` : ''}
        </div>
        <div class="panel"><h2>${icon('fb')} Facebook</h2>
          ${!fb.connected ? `<div class="stat"><span>Estado</span><b class="down">Sin conectar</b></div>
            <p class="muted">PropDesk funciona sin Facebook. Conectalo cuando quieras publicar las propiedades en la página de la inmobiliaria.</p>
            ${API.features.facebookPages ? `<div class="row"><button class="btn fb" data-act="fbpages">${icon('fb')} Vincular mis páginas</button></div>` : '<p class="muted">La integración con Facebook todavía no está configurada en el servidor.</p>'}` : `
          <div class="stat"><span>Cuenta</span><b>${esc(fb.name || u.name)}</b></div>
          ${fb.pages.length ? `<label style="margin:12px 0">Página donde se publican ventas y alquileres<select id="cpage">${fb.pageId ? '' : '<option value="">Elegí una página</option>'}${fb.pages.map(p => opt(p.id, fb.pageId, p.name)).join('')}</select></label>`
            : '<p class="muted">Todavía no hay páginas vinculadas: podés usar PropDesk, pero no publicar en Facebook. Para publicar, vinculá la página de la inmobiliaria (Facebook te va a pedir permiso para administrarla).</p>'}
          <div class="row"><button class="btn fb" data-act="fbpages">${icon('fb')} ${fb.pages.length ? 'Actualizar páginas' : 'Vincular mis páginas'}</button><button class="btn ghost" data-act="reconnect">Volver a conectar</button><button class="btn danger" data-act="fbout">Desconectar</button></div>`}
        </div>
        <div class="panel"><h2>${icon('wa')} WhatsApp Business</h2>
          <div class="stat"><span>Estado</span><b class="${wa.configured ? 'up' : 'down'}">${wa.configured ? 'Conectado ' + esc(wa.displayPhone) : 'Sin conectar'}</b></div>
          ${admin ? `<form id="waf" class="fgrid" style="margin-top:10px">
            <label>ID del número de teléfono<input id="waphone" inputmode="numeric" value="${esc(wa.phoneNumberId || '')}" placeholder="Ej.: 123456789012345"></label>
            <label>Token de acceso (usuario del sistema)<input id="watoken" type="password" autocomplete="off" placeholder="${wa.configured ? 'Guardado: escribí uno nuevo para cambiarlo' : 'EAAG…'}"></label>
            <div class="row w"><button class="btn wa">${wa.configured ? 'Actualizar' : 'Conectar WhatsApp'}</button>${wa.configured ? '<button type="button" class="btn danger" data-act="waout">Desconectar</button>' : ''}</div></form>
            <p class="muted" style="margin:10px 0 4px">URL del webhook para configurar en Meta (campo <b>messages</b>):</p><code>${esc(location.origin)}/webhooks/whatsapp</code>` : '<p class="muted">Solo un administrador puede conectar WhatsApp.</p>'}
        </div>
        <div class="panel"><h2>Seguridad</h2>
          <form id="pwf" class="fgrid">
            <input type="email" autocomplete="username" value="${esc(u.email)}" hidden>
            ${u.hasPassword ? '<label class="w">Contraseña actual<input id="pwcur" type="password" autocomplete="current-password" required></label>' : '<p class="muted w" style="margin:0">Entrás con Google o Facebook. Podés crear una contraseña para entrar también con tu email.</p>'}
            <label>Contraseña nueva<input id="pwnew" type="password" autocomplete="new-password" minlength="10" required></label>
            <label>Repetila<input id="pwnew2" type="password" autocomplete="new-password" minlength="10" required></label>
            <div class="w"><button class="btn">${u.hasPassword ? 'Cambiar contraseña' : 'Crear contraseña'}</button></div>
          </form>
          <p class="sample">Al cambiarla se cierran tus otras sesiones abiertas.</p>
        </div>
        <div class="panel"><h2>Sesión</h2>
          <div class="stat"><span>Usuario</span><b>${esc(u.name)}</b></div>
          <div class="stat"><span>Email</span><span>${esc(u.email || '—')}</span></div>
          <div class="stat"><span>Formas de ingreso</span><span>${u.providers.map(p => ({ google: 'Google', facebook: 'Facebook', password: 'Email y contraseña' }[p] || p)).join(', ')}</span></div>
          <button class="btn ghost" data-act="logout" style="margin-top:12px">Cerrar sesión</button>
        </div>
      </section>`;
    const loadTeam = async () => {
      try {
        const t = await API.team();
        $('#team').innerHTML = `${t.members.map(m => `<div class="stat"><span><b>${esc(m.name)}</b><br><small class="muted">${esc(m.email || '')}</small></span>
          <span class="row" style="gap:6px;flex-wrap:nowrap">${role === 'owner' && m.role !== 'owner' ? `<select data-role="${esc(m.id)}" aria-label="Rol de ${esc(m.name)}" style="width:auto;min-height:36px;padding:4px 8px">${['admin', 'agent'].map(r => opt(r, m.role, ROLES[r])).join('')}</select>` : `<span class="pill">${ROLES[m.role]}</span>`}
          ${admin && m.role !== 'owner' && m.id !== u.id && (role === 'owner' || m.role === 'agent') ? `<button class="btn danger sm" data-rm="${esc(m.id)}" data-name="${esc(m.name)}" aria-label="Quitar a ${esc(m.name)}">Quitar</button>` : ''}</span></div>`).join('')}
          ${t.invites.length ? `<h3 style="margin-top:12px">Invitaciones pendientes</h3>${t.invites.map(i => `<div class="stat"><span>${esc(i.email)} · ${ROLES[i.role]}</span><button class="btn ghost sm" data-cancel="${esc(i.id)}">Cancelar</button></div>`).join('')}` : ''}`;
      } catch (err) { $('#team').innerHTML = `<p class="muted">${esc(err.message)}</p>`; }
    };
    loadTeam();
    view.onchange = async e => {
      try {
        if (e.target.id === 'cpage' && e.target.value) { await API.choosePage(e.target.value); renderMe(); toast('Página actualizada'); }
        if (e.target.dataset.role) { await API.setRole(e.target.dataset.role, e.target.value); toast('Rol actualizado'); }
      } catch (err) { toast(err.message); }
    };
    view.onsubmit = async e => {
      e.preventDefault();
      const b = $('button:not([type=button])', e.target); b.disabled = true;
      try {
        if (e.target.id === 'orgf') { await API.renameOrg($('#orgname').value); renderMe(); toast('Nombre guardado'); }
        if (e.target.id === 'waf') { await API.saveWhatsAppAccount($('#waphone').value, $('#watoken').value); toast('WhatsApp conectado'); vConn(); return; }
        if (e.target.id === 'invf') { await API.invite($('#invemail').value, $('#invrole').value); $('#invemail').value = ''; toast('Invitación enviada por email'); loadTeam(); }
        if (e.target.id === 'pwf') {
          if ($('#pwnew').value !== $('#pwnew2').value) throw new Error('Las contraseñas no coinciden.');
          await API.changePassword($('#pwcur')?.value || '', $('#pwnew').value); toast('Contraseña guardada'); vConn(); return;
        }
      } catch (err) { toast(err.message); }
      b.disabled = false;
    };
    view.onclick = e => {
      const t = e.target, a = t.closest('[data-act]')?.dataset.act;
      if (a === 'reconnect') API.connectFacebook();
      if (a === 'fbpages') API.connectFacebook(true);
      if (a === 'logout') API.logout();
      if (a === 'waout') confirmBox('¿Desconectar WhatsApp? Dejarán de llegar mensajes a la bandeja.', 'Desconectar', async () => { try { await API.deleteWhatsAppAccount(); vConn(); } catch (err) { toast(err.message); } });
      if (a === 'fbout') confirmBox('¿Desconectar Facebook? Vas a tener que conectarlo de nuevo para publicar en Facebook.', 'Desconectar', async () => { try { await API.disconnectFacebook(); boot(); } catch (err) { toast(err.message); } });
      const rm = t.closest('[data-rm]');
      if (rm) confirmBox(`¿Quitar a ${rm.dataset.name} del equipo?`, 'Quitar', async () => { try { await API.removeMember(rm.dataset.rm); toast('Persona quitada del equipo'); loadTeam(); } catch (err) { toast(err.message); } });
      const c = t.closest('[data-cancel]');
      if (c) API.cancelInvite(c.dataset.cancel).then(loadTeam, err => toast(err.message));
    };
  }

  // ---------- Acceso: cuentas, verificación, recuperación y conexión obligatoria de Facebook ----------
  const gate = $('#gate'), app = $('.app');
  const params = new URLSearchParams(location.search);
  const clearParams = () => { try { history.replaceState(null, '', '/' + location.hash); } catch { } };
  const GOOGLE_ICON = '<svg class="ico" viewBox="0 0 24 24"><path d="M21 12.2c0-.7-.1-1.3-.2-1.9H12v3.6h5a4.3 4.3 0 0 1-1.9 2.8v2.3h3A9 9 0 0 0 21 12.2z" fill="#4285F4" stroke="none"/><path d="M12 21c2.4 0 4.5-.8 6-2.2l-3-2.3a5.4 5.4 0 0 1-8-2.8H4v2.4A9 9 0 0 0 12 21z" fill="#34A853" stroke="none"/><path d="M7 13.7a5.4 5.4 0 0 1 0-3.4V7.9H4a9 9 0 0 0 0 8.2z" fill="#FBBC05" stroke="none"/><path d="M12 6.6c1.3 0 2.5.5 3.4 1.3l2.6-2.6A9 9 0 0 0 4 7.9l3 2.4a5.4 5.4 0 0 1 5-3.7z" fill="#EA4335" stroke="none"/></svg>';

  function showGate(html, bind) {
    app.hidden = true; gate.hidden = false;
    gate.innerHTML = `<div class="gbox"><div class="brand dark"><i>P</i>PropDesk</div>${html}</div>`;
    gate.onsubmit = gate.onclick = null;
    bind?.();
    $('input:not([type=hidden]):not([readonly])', gate)?.focus();
  }
  // Envía un formulario del acceso con el botón deshabilitado mientras espera.
  const formHandler = fn => async e => {
    e.preventDefault();
    const b = $('button[type=submit],form button:not([type])', gate);
    if (b) b.disabled = true;
    try { await fn(e); } catch (err) { showErr(err.message, err.code); }
    if (b && b.isConnected) b.disabled = false;
  };
  function showErr(msg, code) {
    const el = $('#gerr', gate); if (!el) return toast(msg);
    el.hidden = false;
    el.innerHTML = esc(msg) + (code === 'EMAIL_NOT_VERIFIED' ? ' <button type="button" class="linkbtn" data-go="resend">Reenviar email</button>' : '');
  }
  const socialBtns = () => `${API.features.google ? `<button type="button" class="btn gbtn" data-login="google">${GOOGLE_ICON}Continuar con Google</button>` : ''}
    ${API.features.facebook ? `<button type="button" class="btn fb" data-login="facebook">${icon('fb')} Continuar con Facebook</button>` : ''}`;
  const bindCommon = () => {
    gate.onclick = e => {
      const l = e.target.closest('[data-login]'); if (l) API.loginWith(l.dataset.login);
      const g = e.target.closest('[data-go]'); if (!g) return;
      const to = g.dataset.go, email = $('#aemail', gate)?.value || '';
      if (to === 'login') loginScreen(email);
      if (to === 'signup') signupScreen(email);
      if (to === 'forgot') forgotScreen(email);
      if (to === 'resend') API.resendVerification(email).then(() => checkEmailScreen(email, 'Te reenviamos el email de verificación.'));
    };
  };

  function loginScreen(email = '', note = '') {
    showGate(`<h1>Ingresá a PropDesk</h1>${note ? `<p class="okmsg">${esc(note)}</p>` : ''}
      <form id="loginf" class="gform">
        <label>Email<input id="aemail" type="email" autocomplete="username" value="${esc(email)}" required></label>
        <label>Contraseña<input id="apass" type="password" autocomplete="current-password" required></label>
        <p id="gerr" class="errmsg" role="alert" hidden></p>
        <button class="btn y" type="submit">Ingresar</button>
      </form>
      <button type="button" class="linkbtn" data-go="forgot">Olvidé mi contraseña</button>
      ${socialBtns() ? `<div class="or">o</div>${socialBtns()}` : ''}
      <p class="muted">¿No tenés cuenta? <button type="button" class="linkbtn" data-go="signup">Creá una gratis</button></p>`, () => {
      bindCommon();
      $('#loginf').onsubmit = formHandler(async () => { await API.login($('#aemail').value, $('#apass').value); boot(); });
    });
  }
  function signupScreen(email = '', invite = null) {
    showGate(`<h1>${invite ? `Sumate a ${esc(invite.orgName)}` : 'Creá tu cuenta'}</h1>
      <p class="muted">${invite ? `Te invitaron como ${invite.role === 'admin' ? 'administrador' : 'agente'}. Creá tu contraseña para entrar.` : 'Empezá a gestionar las propiedades y consultas de tu inmobiliaria.'}</p>
      <form id="signf" class="gform">
        <label>Tu nombre y apellido<input id="aname" autocomplete="name" maxlength="120" required></label>
        ${invite ? '' : '<label>Nombre de la inmobiliaria<input id="aorg" autocomplete="organization" maxlength="120" required></label>'}
        <label>Email<input id="aemail" type="email" autocomplete="username" value="${esc(invite ? invite.email : email)}" ${invite ? 'readonly' : ''} required></label>
        <label>Contraseña<input id="apass" type="password" autocomplete="new-password" minlength="10" required><small class="muted">Al menos 10 caracteres.</small></label>
        <label>Repetí la contraseña<input id="apass2" type="password" autocomplete="new-password" minlength="10" required></label>
        <p id="gerr" class="errmsg" role="alert" hidden></p>
        <button class="btn y" type="submit">Crear cuenta</button>
      </form>
      ${!invite && socialBtns() ? `<div class="or">o registrate con</div>${socialBtns()}` : ''}
      <p class="muted">¿Ya tenés cuenta? <button type="button" class="linkbtn" data-go="login">Ingresá</button></p>`, () => {
      bindCommon();
      $('#signf').onsubmit = formHandler(async () => {
        if ($('#apass').value !== $('#apass2').value) throw new Error('Las contraseñas no coinciden.');
        const r = await API.signup({ name: $('#aname').value, orgName: $('#aorg')?.value, email: $('#aemail').value, password: $('#apass').value, inviteToken: invite?.token });
        params.delete('invite'); clearParams();
        if (r.needsVerification) return checkEmailScreen($('#aemail').value);
        boot();
      });
    });
  }
  function checkEmailScreen(email, note = '') {
    showGate(`<h1>Revisá tu email</h1>${note ? `<p class="okmsg">${esc(note)}</p>` : ''}
      <p>Te enviamos un enlace a <b>${esc(email)}</b> para confirmar tu cuenta. Abrilo desde este dispositivo para entrar.</p>
      <p class="muted">¿No llegó? Revisá la carpeta de spam o pedí otro.</p>
      <input id="aemail" type="hidden" value="${esc(email)}">
      <button type="button" class="btn ghost" data-go="resend">Reenviar email</button>
      <button type="button" class="linkbtn" data-go="login">Volver al inicio de sesión</button>`, bindCommon);
  }
  function forgotScreen(email = '') {
    showGate(`<h1>Recuperá tu contraseña</h1><p class="muted">Te enviamos un enlace para crear una contraseña nueva.</p>
      <form id="forgotf" class="gform">
        <label>Email<input id="aemail" type="email" autocomplete="username" value="${esc(email)}" required></label>
        <p id="gerr" class="errmsg" role="alert" hidden></p>
        <button class="btn y" type="submit">Enviar enlace</button>
      </form>
      <button type="button" class="linkbtn" data-go="login">Volver al inicio de sesión</button>`, () => {
      bindCommon();
      $('#forgotf').onsubmit = formHandler(async () => {
        await API.forgot($('#aemail').value);
        loginScreen($('#aemail').value, 'Si el email está registrado, te llegará un enlace en unos minutos. Vence en 1 hora.');
      });
    });
  }
  function resetScreen(token) {
    showGate(`<h1>Creá una contraseña nueva</h1>
      <form id="resetf" class="gform">
        <label>Contraseña nueva<input id="apass" type="password" autocomplete="new-password" minlength="10" required><small class="muted">Al menos 10 caracteres.</small></label>
        <label>Repetila<input id="apass2" type="password" autocomplete="new-password" minlength="10" required></label>
        <p id="gerr" class="errmsg" role="alert" hidden></p>
        <button class="btn y" type="submit">Guardar y entrar</button>
      </form>
      <button type="button" class="linkbtn" data-go="forgot">Pedir otro enlace</button>`, () => {
      bindCommon();
      $('#resetf').onsubmit = formHandler(async () => {
        if ($('#apass').value !== $('#apass2').value) throw new Error('Las contraseñas no coinciden.');
        await API.reset(token, $('#apass').value); clearParams(); toast('Contraseña actualizada'); boot();
      });
    });
  }
  function messageScreen(title, text, retry) {
    showGate(`<h1>${esc(title)}</h1><p class="muted">${esc(text)}</p>${retry ? '<button class="btn" id="gretry">Reintentar</button>' : '<button type="button" class="btn ghost" data-go="login">Ir al inicio de sesión</button>'}`,
      () => { bindCommon(); $('#gretry') && ($('#gretry').onclick = retry); });
  }
  function renderMe() {
    const u = API.user;
    $('#me').innerHTML = `<a href="#conexiones" data-r="conexiones" class="${parse()[0] === 'conexiones' ? 'on' : ''}">${u.picture ? `<img src="${esc(u.picture)}" alt="">` : `<span class="av">${esc((u.name || '?')[0])}</span>`}<span><b>${esc(u.name)}</b><small>${esc(u.org.name)}</small></span></a>`;
  }

  async function boot() {
    await API.init();
    if (!API.online) {
      // Los servidores gratuitos (por ejemplo Render) se duermen sin uso y tardan hasta un minuto en despertar: se reintenta solo.
      boot.tries = (boot.tries || 0) + 1;
      clearTimeout(boot.rt);
      if (boot.tries <= 24) {
        if (boot.tries > 1) showGate('<h1>Conectando con PropDesk…</h1><p class="muted">El servidor se está iniciando. Si no se usó en un rato, puede tardar hasta un minuto.</p>');
        boot.rt = setTimeout(boot, boot.tries === 1 ? 1500 : 5000);
        return;
      }
      boot.tries = 0;
      return messageScreen('No se pudo conectar con PropDesk', 'El servidor no responde. Revisá tu conexión a internet y probá de nuevo en unos segundos.', boot);
    }
    boot.tries = 0;
    // Enlaces que llegan por email: verificación, recuperación e invitación
    const verify = params.get('verify'), reset = params.get('reset'), invite = params.get('invite');
    if (verify) {
      params.delete('verify'); clearParams();
      try { await API.verifyEmail(verify); toast('¡Email confirmado! Bienvenido a PropDesk.'); }
      catch (err) { return messageScreen('No pudimos confirmar tu email', err.message); }
    }
    if (reset) { params.delete('reset'); return resetScreen(reset); }
    if (params.get('forgot')) { params.delete('forgot'); clearParams(); return forgotScreen(); }
    if (invite) {
      let info;
      try { info = { ...(await API.inviteInfo(invite)), token: invite }; } catch (err) { params.delete('invite'); clearParams(); return messageScreen('Invitación no válida', err.message); }
      if (API.user) {
        params.delete('invite'); clearParams();
        try { await API.acceptInvite(invite); toast(`Te sumaste a ${info.orgName}`); } catch (err) { toast(err.message); }
      } else if (info.registered) {
        return loginScreen(info.email, `Ingresá con tu cuenta para sumarte a ${info.orgName}. Después volvé a abrir el enlace de la invitación.`);
      } else return signupScreen(info.email, info);
    }
    const u = API.user;
    if (!u) return loginScreen();
    if (API.features.requireFacebook && !u.facebook.connected) return showGate(`<h1>Conectá tu cuenta de Facebook</h1>
      <p class="muted">Hola ${esc(u.name.split(' ')[0])}. PropDesk publica las propiedades en la página de Facebook de la inmobiliaria, así que este paso es obligatorio.</p>
      <ul class="tips"><li>Vamos a pedir permiso para ver tus páginas y publicar en ellas.</li><li>Nunca publicamos nada sin que lo confirmes.</li></ul>
      ${API.features.facebook ? `<button class="btn fb" id="gconn">${icon('fb')} Conectar Facebook</button>` : '<p class="errmsg">La integración con Facebook todavía no está configurada en el servidor. Avisale al administrador.</p>'}
      <button class="btn ghost" id="gout">Cerrar sesión</button>`,
      () => { $('#gconn') && ($('#gconn').onclick = API.connectFacebook); $('#gout').onclick = API.logout; });
    if (!u.facebook.pageId && u.facebook.pages.length && !boot.skipPage) return showGate(`<h1>Elegí la página</h1><p class="muted">¿En qué página de Facebook querés publicar las propiedades? Ventas y alquileres se publican juntas en la misma página.</p>
      <div class="pages">${u.facebook.pages.map(p => `<button class="btn ghost" data-page="${esc(p.id)}">${icon('fb')} ${esc(p.name)}</button>`).join('')}</div>
      <button type="button" class="linkbtn" id="gskip">Elegir más tarde</button>`,
      () => { $$('[data-page]').forEach(b => b.onclick = async () => { try { await API.choosePage(b.dataset.page); boot(); } catch (e) { toast(e.message); } }); $('#gskip').onclick = () => { boot.skipPage = true; boot(); }; });
    try { const b = await API.bootstrap(); db = { props: b.props, convs: b.convs, tagset: b.tagset, since: b.serverTime }; }
    catch (e) { return messageScreen('No se pudieron cargar los datos', e.message, boot); }
    gate.hidden = true; app.hidden = false;
    renderMe(); route();
    clearInterval(boot.t); boot.t = setInterval(pollInbox, 20000);
  }

  // ---------- Arranque ----------
  addEventListener('hashchange', () => { if (!app.hidden) { renderMe(); route(); } });
  const err = params.get('error');
  if (err) { toast(err); params.delete('error'); clearParams(); }
  boot();
}
