'use strict';

// A PÁGINA DO PORTAL ABRIU MESMO? (0.8.2, 29/12/2026 — ERR-2103)
//
// Até a 0.8.1 cada janela carregava o portal UMA vez, quando o programa abria. Em 29/12 o PC da ponte reiniciou e o programa
// abriu com a internet da loja fora; as páginas do iFood e da 99 não carregaram e
// ninguém tentou de novo: as duas janelas ficaram em branco pelo resto da noite, e a ponte dizia "sem login" — mandava a
// loja entrar com um login que não faltava. Agora a página é acompanhada enquanto o programa está aberto:
//  • NÃO ABRIU (sem internet, o site não respondeu, erro do servidor, a página travou): tenta de novo sozinha, sem parar —
//    em 5, 10, 20 e 30 s, e depois de minuto em minuto;
//  • abriu EM BRANCO (o endereço respondeu e nada apareceu na tela): recarrega;
//  • o CHAT CAIU com a página aberta e não voltou em 1 min, com a internet boa e ninguém mexendo: recarrega UMA vez;
//  • com o chat aberto, nunca mexe.
// Quem decide é o que se VÊ na página, nunca só o tempo: sem conseguir medir, a página vale como aberta (o de antes).
//
// O que o Electron avisa foi medido no de verdade (45.8.2, 29/12): a página que não abre dá `did-fail-load`, e o erro do
// servidor (503, com ou sem corpo) dá `did-navigate` com o código; a escuta do chat (o depurador) continua ligada depois da
// falha, da recarga e da página que trava; e a conexão do chat da página ANTERIOR nunca avisa que fechou — por isso toda
// página nova manda o leitor esquecer as conexões de antes (`aoTrocarDePagina`), senão a ponte segue dizendo "logado".
//
// O `wc` e o relógio vêm de fora: a regra inteira se testa sem abrir o programa.

const SEG = 1000;
const MIN = 60 * SEG;

const PRAZOS = Object.freeze({
  abrirMs: 90 * SEG, // sem resposta nenhuma neste tempo: desiste desta carga e tenta de novo
  esperas: Object.freeze([5 * SEG, 10 * SEG, 20 * SEG, 30 * SEG, MIN]), // entre uma tentativa e outra (a última vale para sempre)
  olharMs: 5 * SEG, // de quanto em quanto tempo olha a página que acabou de responder
  medirMs: 10 * SEG, // a medida que não volta neste prazo é "não medi", nunca "está em branco"
  semMedirMs: 3 * MIN, // sem conseguir medir por este tempo, vale como aberta
  brancoMs: MIN, // em branco por este tempo, já sem baixar nada: recarrega
  brancoBaixandoMs: 3 * MIN, // em branco e ainda baixando (o PC da loja é lento)
  esperasEmBranco: Object.freeze([0, MIN, 2 * MIN, 5 * MIN]), // antes de cada recarga da página em branco
  chatVoltarMs: MIN, // quanto o chat que caiu tem para voltar sozinho
});

/** Os prazos encurtados para a prova no programa de verdade (`REGEM_PONTE_PAGINA_ESCALA=0.05`); sem escala, os de sempre. */
function prazosNaEscala(escala) {
  const e = Number(escala);
  if (!(e > 0) || e >= 1) return PRAZOS;
  const menor = (v) => (Array.isArray(v) ? v.map(menor) : Math.max(1, Math.round(v * e)));
  return Object.fromEntries(Object.entries(PRAZOS).map(([k, v]) => [k, menor(v)]));
}

const ABORTADA = -3; // a própria página (ou uma carga nova) desistiu desta: não é falha
const SEM_INTERNET = new Set([-21, -105, -106, -109, -137, -138, -331]); // rede trocando, sem endereço, sem conexão, sem rota…
const SEM_RESPOSTA = new Set([-7, -100, -101, -102, -103, -104, -107, -118, -130, -324, -337, -352, -356]);

/** O motivo, numa palavra, do código de erro de rede do navegador. */
function motivoDoCodigo(codigo) {
  const c = Number(codigo);
  if (SEM_INTERNET.has(c) || (c <= -800 && c > -900)) return 'sem_internet'; // -8xx: o nome do site não se achou
  if (SEM_RESPOSTA.has(c)) return 'sem_resposta';
  if (c <= -200 && c > -220) return 'certificado';
  if (c === -379) return 'site_com_erro';
  return 'outro';
}

const FRASES = Object.freeze({
  sem_internet: 'sem internet',
  sem_resposta: 'o site não respondeu',
  demorou: 'o site demorou demais',
  site_com_erro: 'o site está com erro',
  certificado: 'confira a data e a hora do Windows',
  travou: 'a página travou',
  em_branco: 'ficou em branco',
  outro: 'o site não abriu',
});

/** O motivo como a loja lê ("sem internet", "o site não respondeu"…). */
const fraseDoMotivo = (motivo) => FRASES[motivo] || FRASES.outro;

// Há algo na tela para uma pessoa ler ou usar? Texto visível, um campo, um botão, um link, um quadro grande ou um componente
// com a árvore própria. O logotipo ou a rodinha de "carregando" sozinhos contam como nada: é assim que o portal fica quando
// o endereço respondeu e o resto da página não veio.
const TEM_ALGO_NA_TELA = `(() => {
  const b = document.body;
  if (!b) return false;
  if (String(b.innerText || '').trim() !== '') return true;
  const aparece = (el, minimo) => {
    const r = el.getBoundingClientRect();
    return r.width >= minimo && r.height >= minimo && getComputedStyle(el).visibility !== 'hidden';
  };
  for (const el of b.querySelectorAll('input, textarea, select, button, a[href], [role="button"]')) if (aparece(el, 2)) return true;
  for (const el of b.querySelectorAll('iframe')) if (aparece(el, 200)) return true;
  for (const el of b.querySelectorAll('*')) if (el.shadowRoot && el.shadowRoot.childElementCount && aparece(el, 2)) return true;
  return false;
})()`;

/**
 * O que a janela diz no lugar da página que não abriu (a página de erro do Electron é toda branca, e foi isso que a loja viu
 * em 29/12). Só escreve na página de erro ou na vazia do começo, nunca na do portal.
 */
function roteiroDaExplicacao(nome, motivo) {
  const titulo = `${nome.charAt(0).toUpperCase()}${nome.slice(1)} não abriu neste computador`;
  const linhas = [`Motivo: ${fraseDoMotivo(motivo)}.`, 'O programa tenta de novo sozinho, sem parar, até abrir.', 'Não é o login: não precisa entrar de novo nem fechar esta janela.'];
  return `((titulo, linhas) => {
    if (!['chrome-error:', 'about:'].includes(location.protocol) || !document.body) return false;
    const caixa = document.createElement('main');
    caixa.style.cssText = 'max-width:36rem;margin:18vh auto 0;padding:0 1.5rem;font:18px/1.5 "Segoe UI",sans-serif;color:#0F2230';
    const h = document.createElement('h1');
    h.style.cssText = 'font-size:1.6rem;line-height:1.25;margin:0 0 1rem';
    h.textContent = titulo;
    caixa.append(h, ...linhas.map((l) => { const p = document.createElement('p'); p.style.margin = '0 0 .6rem'; p.textContent = l; return p; }));
    document.body.style.background = '#EDF0F4';
    document.body.replaceChildren(caixa);
    return true;
  })(${JSON.stringify(titulo)}, ${JSON.stringify(linhas)})`;
}

// O relógio do processo, que não anda para trás quando o Windows acerta a hora (V144).
const RELOGIO = Object.freeze({ agora: () => performance.now(), agendar: (f, ms) => setTimeout(f, ms), cancelar: (id) => clearTimeout(id) });

class PaginaDoPortal {
  /**
   * @param {Electron.WebContents} wc
   * @param {{ endereco: string, nome?: string, preparar?: (primeira: boolean) => Promise<any>, emUso?: () => Promise<boolean>,
   *           aoMudar?: (agora: object, antes: object) => void, aoTrocarDePagina?: () => void, prazos?: object, relogio?: object }} o
   *   `preparar` roda antes de cada carga (a escuta da rede tem de estar ligada — ERR-376); `emUso` diz se alguém está
   *   mexendo na janela; `aoTrocarDePagina` avisa que a página de antes acabou (o que ela tinha aberto acabou junto).
   */
  constructor(wc, { endereco, nome = 'a página', preparar, emUso, aoMudar, aoTrocarDePagina, prazos = PRAZOS, relogio = RELOGIO }) {
    Object.assign(this, { wc, endereco, nome, preparar, emUso, aoMudar, aoTrocarDePagina, prazos, relogio });
    this.estado = 'abrindo'; // abrindo | aberta | nao_abriu (segue "nao_abriu" durante as novas tentativas)
    this.motivo = null;
    this.codigo = null;
    this.desde = relogio.agora();
    this.tentativas = 0; // cargas desde a última vez que a página esteve aberta
    this.falhas = 0; // falhas seguidas (escolhem a espera)
    this.brancos = 0; // vezes seguidas em branco
    this.vez = 0; // a carga de agora: o que chega de uma anterior não conta
    this.carregando = false;
    this.respondeu = false; // o endereço respondeu nesta carga
    this.falhou = false; // esta carga já contou como falha (o Electron avisa pelo evento E pela recusa da chamada)
    this.olhada = 0; // a medida de agora: a que volta de uma página anterior não conta
    this.esteveLogado = false;
    this.caiuEm = 0;
    this.valeRecarregar = false; // o chat caiu, ou a rede falhou, com a página aberta: vale UMA recarga
    this.semRede = false;
    this.relogios = { prazo: null, espera: null, olhar: null };
    this.parada = false;
    const ouvir = {
      'did-fail-load': (_e, codigo, _descricao, _url, principal) => {
        if (principal && codigo !== ABORTADA) this._falhou(motivoDoCodigo(codigo), codigo);
      },
      'did-navigate': (_e, url, http) => {
        if (/^about:/i.test(String(url))) return;
        this._trocouDePagina();
        if (Number(http) >= 500) this._falhou('site_com_erro', Number(http));
        else this._respondeu();
      },
      'render-process-gone': (_e, d) => {
        if (!d || d.reason !== 'clean-exit') this._falhou('travou', (d && d.reason) || null);
      },
    };
    for (const [ev, f] of Object.entries(ouvir)) wc.on(ev, f);
    this._calar = () => {
      for (const [ev, f] of Object.entries(ouvir)) wc.removeListener(ev, f);
    };
  }

  /** Abre o portal pela primeira vez. */
  abrir() {
    return this._carregar();
  }

  /** `haMs` = há quanto tempo está neste estado (duração, não hora: o relógio do PC pode ser acertado no meio). */
  situacao() {
    return { estado: this.estado, motivo: this.motivo, codigo: this.codigo, haMs: Math.max(0, this.relogio.agora() - this.desde), tentativas: this.tentativas };
  }

  /** A pessoa pediu a janela ("Abrir o Gestor do iFood"): não espera a próxima tentativa, e a página em branco recarrega já. */
  async tentarAgora() {
    if (this.parada || this.carregando) return;
    if (this.relogios.espera !== null) return void this._carregar({ semCache: this.motivo === 'em_branco' });
    // acabou de responder: ainda está montando a tela
    if (!this.respondeu || this.relogio.agora() - this.olhandoDesde < 2 * this.prazos.olharMs) return;
    const olhada = this.olhada;
    if ((await this._temAlgo()) === false && olhada === this.olhada && !this.parada && !this.carregando) this._emBranco({ ja: true });
  }

  /**
   * A cada sinal de vida (30 s). `logado` = o chat está aberto; `redeBoaHaMs` = há quanto tempo a internet responde (0 = sem
   * internet agora; sem saber, vale como boa).
   */
  conferir({ logado = false, redeBoaHaMs = Infinity } = {}) {
    if (this.parada) return;
    const t = this.relogio.agora();
    const redeVoltou = this.semRede && redeBoaHaMs > 0;
    this.semRede = !(redeBoaHaMs > 0);
    if (logado) {
      this.esteveLogado = true;
      this.valeRecarregar = false;
      // o chat aberto prova a página — também a de antes, quando a recarga só demorou e não chegou a trocá-la
      if (this.estado !== 'aberta' && !this.carregando && (this.respondeu || this.motivo === 'demorou')) this._abriu();
      return;
    }
    if (this.esteveLogado) {
      this.esteveLogado = false;
      this.caiuEm = t;
      this.valeRecarregar = true;
    }
    if (this.semRede) this.valeRecarregar = true;
    if (redeVoltou && this.relogios.espera !== null) return void this._carregar({ semCache: this.motivo === 'em_branco' });
    if (this.estado !== 'aberta' || !this.respondeu || this.relogios.olhar !== null) return;
    const espera = this.prazos.chatVoltarMs;
    if (this.valeRecarregar && redeBoaHaMs >= espera && t - Math.max(this.desde, this.caiuEm) >= espera) return void this._recarregarUmaVez();
    this._aindaTemAlgo();
  }

  /** Fecharam a janela de vez: nada mais tenta nem avisa. */
  parar() {
    this.parada = true;
    this._limpar();
    this._calar();
  }

  // ---------- por dentro ----------

  _limpar() {
    for (const k of Object.keys(this.relogios)) {
      if (this.relogios[k] !== null) this.relogio.cancelar(this.relogios[k]);
      this.relogios[k] = null;
    }
    this.olhada += 1;
  }

  _agendar(qual, ms, f) {
    if (this.relogios[qual] !== null) this.relogio.cancelar(this.relogios[qual]);
    this.relogios[qual] = this.relogio.agendar(() => {
      this.relogios[qual] = null;
      if (!this.parada) f();
    }, ms);
  }

  _trocouDePagina() {
    if (!this.parada && this.aoTrocarDePagina) this.aoTrocarDePagina();
  }

  _mudar(estado, motivo = null, codigo = null) {
    const antes = this.situacao();
    this.codigo = codigo;
    if (estado === this.estado && motivo === this.motivo) return;
    if (estado !== this.estado) this.desde = this.relogio.agora();
    this.estado = estado;
    this.motivo = motivo;
    if (this.aoMudar) this.aoMudar(this.situacao(), antes);
  }

  async _carregar({ semCache = false } = {}) {
    if (this.parada || this.wc.isDestroyed()) return;
    this._limpar();
    const vez = ++this.vez;
    this.carregando = true;
    this.respondeu = false;
    this.falhou = false;
    this.tentativas += 1;
    this._agendar('prazo', this.prazos.abrirMs, () => this._falhou('demorou', null, vez));
    try {
      if (this.preparar) await this.preparar(vez === 1);
    } catch {
      /* sem a escuta pronta a página abre do mesmo jeito: a leitura é que diz se falta algo */
    }
    if (this.parada || vez !== this.vez || this.falhou || this.wc.isDestroyed()) return;
    try {
      if (semCache) this.wc.reloadIgnoringCache();
      else await this.wc.loadURL(this.endereco);
    } catch (e) {
      const codigo = e && Number.isFinite(e.errno) ? e.errno : null;
      if (codigo !== ABORTADA) this._falhou(motivoDoCodigo(codigo), codigo, vez);
    }
  }

  _falhou(motivo, codigo, vez = this.vez) {
    if (this.parada || vez !== this.vez || this.falhou) return;
    this._limpar();
    this.falhou = true;
    this.carregando = false;
    this.respondeu = false;
    const espera = this.prazos.esperas[Math.min(this.falhas, this.prazos.esperas.length - 1)];
    this.falhas += 1;
    this._agendar('espera', espera, () => this._carregar());
    if (motivo === 'demorou') this._semDerrubar(() => this.wc.stop()); // nada trocou: a página de antes segue na janela
    else this._trocouDePagina();
    this._mudar('nao_abriu', motivo, codigo);
    this._explicar(vez);
  }

  _respondeu() {
    if (this.parada) return;
    this._limpar();
    this.carregando = false;
    this.respondeu = true;
    this.falhou = false;
    this._comecarAOlhar();
  }

  /** Olha a página de tempos em tempos até ver algo nela — ou até concluir que ficou em branco. */
  _comecarAOlhar() {
    const t = this.relogio.agora();
    this.olhandoDesde = t;
    this.baixandoAte = t;
    this.medidaEm = t;
    this._agendar('olhar', this.prazos.olharMs, () => this._olhar());
  }

  async _olhar() {
    const olhada = this.olhada;
    const algo = await this._temAlgo();
    if (this.parada || olhada !== this.olhada) return;
    if (algo === true) return this._abriu();
    const t = this.relogio.agora();
    if (algo === null) {
      if (t - this.medidaEm >= this.prazos.semMedirMs) return this._abriu();
    } else {
      this.medidaEm = t;
      if (this._baixando()) this.baixandoAte = t;
      const passou = t - this.baixandoAte >= this.prazos.brancoMs || t - this.olhandoDesde >= this.prazos.brancoBaixandoMs;
      if (passou && this.relogios.espera === null) this._emBranco();
    }
    // segue olhando também enquanto espera a hora de recarregar: a página lenta que apareceu não se recarrega
    this._agendar('olhar', this.prazos.olharMs, () => this._olhar());
  }

  _abriu() {
    this._limpar();
    this.respondeu = true;
    this._mudar('aberta');
    this.falhas = 0;
    this.brancos = 0;
    this.tentativas = 0;
  }

  _emBranco({ ja = false } = {}) {
    const esperas = this.prazos.esperasEmBranco;
    const espera = ja ? 0 : esperas[Math.min(this.brancos, esperas.length - 1)];
    // o pedaço que faltou pode estar guardado estragado: as duas primeiras vezes baixam tudo de novo
    const semCache = this.brancos < 2;
    this.brancos += 1;
    this._agendar('espera', espera, () => this._carregar({ semCache }));
    this._mudar('nao_abriu', 'em_branco');
  }

  /** A página aberta e sem o chat: ficou em branco no meio do caminho? Se ficou, começa a contar. */
  async _aindaTemAlgo() {
    const olhada = this.olhada;
    const algo = await this._temAlgo();
    if (algo !== false || this.parada || olhada !== this.olhada || this.relogios.olhar !== null) return;
    this._comecarAOlhar();
  }

  async _recarregarUmaVez() {
    const olhada = this.olhada;
    // sem saber (ou sem resposta no prazo), é como se alguém estivesse mexendo
    const uso = this.emUso ? (await this._noPrazo(() => this.emUso())) !== false : false;
    if (uso || this.parada || olhada !== this.olhada || !this.valeRecarregar) return;
    this.valeRecarregar = false;
    this._mudar('abrindo', 'chat_nao_voltou');
    this._carregar();
  }

  /** true = há algo na tela · false = nada · null = não deu para medir. */
  _temAlgo() {
    return this._noPrazo(() => this.wc.mainFrame.executeJavaScript(TEM_ALGO_NA_TELA));
  }

  /** O sim ou não que `pergunta` responder — ou null: falhou, ou não respondeu em `medirMs` (a página pode estar presa). */
  async _noPrazo(pergunta) {
    let id = null;
    try {
      const prazo = new Promise((r) => {
        id = this.relogio.agendar(() => r(null), this.prazos.medirMs);
      });
      const v = await Promise.race([pergunta(), prazo]);
      return typeof v === 'boolean' ? v : null;
    } catch {
      return null;
    } finally {
      if (id !== null) this.relogio.cancelar(id);
    }
  }

  _baixando() {
    return this._semDerrubar(() => this.wc.isLoading()) === true;
  }

  /** Escreve o motivo na janela branca, quando a página de erro terminar de abrir. */
  _explicar(vez) {
    const escrever = () => {
      if (this.parada || vez !== this.vez || !this.falhou) return;
      this._semDerrubar(() => this.wc.mainFrame.executeJavaScript(roteiroDaExplicacao(this.nome, this.motivo)).catch(() => {}));
    };
    if (this._baixando()) this.wc.once('did-stop-loading', escrever);
    else escrever();
  }

  _semDerrubar(f) {
    try {
      return f();
    } catch {
      return null; // a janela fechou no meio: o acompanhamento não derruba a ponte
    }
  }
}

module.exports = { PaginaDoPortal, PRAZOS, prazosNaEscala, motivoDoCodigo, fraseDoMotivo, TEM_ALGO_NA_TELA, roteiroDaExplicacao };
