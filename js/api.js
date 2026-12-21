// PropDesk: cliente de la API REST del servidor.
window.API = (() => {
  const api = { user: null, features: {}, online: false };

  async function call(method, url, body) {
    // X-PropDesk: header anti-CSRF que el servidor exige en toda escritura
    const r = await fetch(url, {
      method, credentials: 'same-origin',
      headers: { 'X-PropDesk': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || `Error ${r.status}`), { code: j.code, status: r.status });
    return j;
  }
  const setUser = r => { if (r?.user) api.user = r.user; return r; };

  // Verifica que el servidor responda y carga la sesión (si la hay).
  api.init = async () => {
    api.online = false;
    try {
      const j = await call('GET', '/api/config');
      if (j.app !== 'propdesk') return;
      api.online = true; api.features = j.features;
      try { api.user = (await call('GET', '/api/me')).user; } catch { api.user = null; }
    } catch { }
  };

  // ---------- Cuenta ----------
  api.signup = body => call('POST', '/api/auth/signup', body).then(setUser);
  api.login = (email, password) => call('POST', '/api/auth/login', { email, password }).then(setUser);
  api.verifyEmail = token => call('POST', '/api/auth/verify', { token }).then(setUser);
  api.resendVerification = email => call('POST', '/api/auth/resend-verification', { email });
  api.forgot = email => call('POST', '/api/auth/forgot', { email });
  api.reset = (token, password) => call('POST', '/api/auth/reset', { token, password }).then(setUser);
  api.changePassword = (current, password) => call('POST', '/api/account/password', { current, password }).then(setUser);
  api.inviteInfo = token => call('GET', `/api/auth/invite/${encodeURIComponent(token)}`);
  api.acceptInvite = token => call('POST', '/api/auth/invite/accept', { token }).then(setUser);
  api.loginWith = provider => { location.href = `/auth/${provider}${provider === 'facebook' ? '?mode=login' : ''}`; };
  api.logout = async () => { await call('POST', '/auth/logout').catch(() => { }); location.href = '/'; };

  // ---------- Facebook ----------
  // pages = true pide además los permisos para publicar en páginas (solo al vincular una página).
  api.connectFacebook = pages => { location.href = '/auth/facebook?mode=connect' + (pages === true ? '&pages=1' : ''); };
  api.choosePage = pageId => call('POST', '/api/facebook/page', { pageId }).then(setUser);
  api.disconnectFacebook = () => call('POST', '/api/facebook/disconnect').then(setUser);

  // ---------- Inmobiliaria y equipo ----------
  api.renameOrg = name => call('PATCH', '/api/org', { name }).then(setUser);
  api.team = () => call('GET', '/api/team');
  api.invite = (email, role) => call('POST', '/api/team/invites', { email, role });
  api.cancelInvite = id => call('DELETE', `/api/team/invites/${id}`);
  api.setRole = (userId, role) => call('PATCH', `/api/team/members/${userId}`, { role });
  api.removeMember = userId => call('DELETE', `/api/team/members/${userId}`);
  api.saveWhatsAppAccount = (phoneNumberId, token) => call('PUT', '/api/whatsapp/account', { phoneNumberId, token }).then(setUser);
  api.deleteWhatsAppAccount = () => call('DELETE', '/api/whatsapp/account').then(setUser);

  // ---------- Datos ----------
  api.bootstrap = () => call('GET', '/api/bootstrap');
  api.syncConvs = since => call('GET', '/api/conversations?since=' + encodeURIComponent(since || ''));
  api.saveProperty = p => p.id ? call('PUT', `/api/properties/${p.id}`, p) : call('POST', '/api/properties', p);
  api.setPropStatus = (id, status) => call('PATCH', `/api/properties/${id}/status`, { status });
  api.deleteProperty = id => call('DELETE', `/api/properties/${id}`);
  api.publishPropertyFacebook = (id, body) => call('POST', `/api/properties/${id}/facebook`, body);
  api.sendPropertyWhatsApp = (id, body) => call('POST', `/api/properties/${id}/whatsapp`, body);
  api.createConv = body => call('POST', '/api/conversations', body);
  api.patchConv = (id, fields) => call('PATCH', `/api/conversations/${id}`, fields);
  api.deleteConv = id => call('DELETE', `/api/conversations/${id}`);
  api.replyConv = (id, text) => call('POST', `/api/conversations/${id}/messages`, { text });
  return api;
})();
