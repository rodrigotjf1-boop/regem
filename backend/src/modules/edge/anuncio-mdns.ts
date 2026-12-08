import { Bonjour } from 'bonjour-service';
import { networkInterfaces, type NetworkInterfaceInfo } from 'node:os';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O ANÚNCIO mDNS DO SERVIDOR DA LOJA (`_regem._tcp` + o nome `regem.local`) — os PCs, o KDS e o Ponto acham o servidor por ele.
// SÓ NO SERVIDOR DA LOJA (quem cria é o EdgeService.onApplicationBootstrap, que sai antes na nuvem).
//
// EDGE-R1-90 (auditoria do edge, PDF 345cb252, 07/12/2026): a biblioteca monta os registros de endereço (A/AAAA) com os IPs de
// QUANDO publica e nunca mais os relê. A API subiu com 192.168.1.40, o roteador deu 192.168.1.73 ao servidor e, no mesmo
// processo, `regem.local` seguiu respondendo .40 (e a biblioteca ainda reenviava o pacote velho por até 1 h); a API que subiu
// com a placa desligada nunca publicou endereço nenhum — religada em .73, 10 min depois o nome continuava sem resposta. Agora
// o anúncio acompanha a rede: confere os endereços desta máquina a cada `CONFERIR_ENDERECOS_A_CADA_MS` (e na hora em que o
// multicast-dns assina uma interface nova); mudou, tira os registros de antes (com o "adeus" TTL 0 do IP que saiu), publica de
// novo com os endereços de agora e confere o que o nome passou a responder. Sem endereço nenhum, espera a rede voltar.

/** De quanto em quanto o anúncio confere os endereços desta máquina. */
export const CONFERIR_ENDERECOS_A_CADA_MS = 10_000;

export type EnderecoDoAnuncio = { familia: 'IPv4' | 'IPv6'; ip: string };

/**
 * Os endereços que entram no anúncio, na MESMA regra do `Service.records()` do bonjour-service 1.4 (fora as interfaces internas e
 * as de MAC zerado; IPv4 → registro A, IPv6 → AAAA), em ordem fixa — a lista que muda quando a rede muda.
 */
export function enderecosDoAnuncio(lista: NodeJS.Dict<NetworkInterfaceInfo[]>): EnderecoDoAnuncio[] {
  const fora: EnderecoDoAnuncio[] = [];
  for (const enderecos of Object.values(lista ?? {})) {
    for (const e of enderecos ?? []) {
      if (!e || e.internal || e.mac === '00:00:00:00:00:00') continue;
      const familia = String(e.family);
      if (familia === 'IPv4' || familia === 'IPv6') fora.push({ familia, ip: e.address });
    }
  }
  const vistos = new Set<string>();
  return fora
    .filter((e) => (vistos.has(`${e.familia}:${e.ip}`) ? false : (vistos.add(`${e.familia}:${e.ip}`), true)))
    .sort((a, b) => (a.familia === b.familia ? (a.ip < b.ip ? -1 : a.ip > b.ip ? 1 : 0) : a.familia === 'IPv4' ? -1 : 1));
}

const assinatura = (l: EnderecoDoAnuncio[]) => l.map((e) => `${e.familia}:${e.ip}`).join(',');
const tipoDo = (e: EnderecoDoAnuncio) => (e.familia === 'IPv4' ? 'A' : 'AAAA');
const listaDe = (l: string[]) => (l.length ? l.join(', ') : 'nenhum endereço');

export type ConfigDoAnuncio = { name: string; type: string; port: number; host: string; txt: Record<string, string> };
type Registro = { log(m: string): void; warn(m: string): void };

export class AnuncioMdns {
  /** A instância da biblioteca (o teste do ERR-112 chega ao servidor dela). */
  bonjour?: InstanceType<typeof Bonjour>;
  private servico?: any;
  /** Os endereços do anúncio em vigor (vazio = nada publicado: sem rede ainda). */
  private publicados: EnderecoDoAnuncio[] = [];
  private assinaturaPublicada: string | null = null;
  private relogio?: NodeJS.Timeout;
  private ultimoAviso = 0;
  private parado = false;

  constructor(
    private readonly cfg: ConfigDoAnuncio,
    private readonly registro: Registro,
    private readonly deps: {
      criarBonjour?: (aviso: (e: any) => void) => InstanceType<typeof Bonjour>;
      lerInterfaces?: () => NodeJS.Dict<NetworkInterfaceInfo[]>;
      conferirACadaMs?: number;
    } = {},
  ) {}

  // Erro de rede do mDNS NÃO pode derrubar a API. O padrão da biblioteca é LANÇAR a falha de envio (ex.: EHOSTUNREACH quando a
  // placa de rede cai ou o Wi-Fi reconecta) dentro de um callback: virava exceção não tratada, a API saía e o NSSM a reiniciava
  // — os caixas ficavam sem servidor a cada oscilação da rede (ERR-112). Agora só avisa, no máximo 1x por minuto.
  private readonly aviso = (e: any) => {
    const agora = Date.now();
    if (agora - this.ultimoAviso < 60_000) return;
    this.ultimoAviso = agora;
    this.registro.warn(`mDNS: ${e?.code ? `[${e.code}] ` : ''}${e?.message ?? e} — a API segue no ar; o anúncio volta com a rede`);
  };

  /** Cria o anúncio e o liga à rede: publica com os endereços de agora (ou espera a rede) e passa a conferir. */
  iniciar(): void {
    this.bonjour = (this.deps.criarBonjour ?? ((aviso) => new Bonjour({}, aviso)))(this.aviso);
    const mdns = (this.bonjour as any).server?.mdns;
    mdns?.on?.('error', this.aviso);
    // O multicast-dns confere as interfaces a cada 5 s e avisa quando assina uma nova (IP novo, rede que voltou): confere já.
    mdns?.on?.('networkInterface', () => this.conferir());
    this.conferir();
    // ONDE RODA: só no SERVIDOR DA LOJA — o anúncio só é criado lá (o EdgeService sai antes na nuvem). Pega o que o aviso do
    // multicast-dns não pega: o IP que SAIU (placa desligada, troca de rede) e a lista de endereços que mudou sem interface nova.
    this.relogio = setInterval(() => this.conferir(), this.deps.conferirACadaMs ?? CONFERIR_ENDERECOS_A_CADA_MS);
    this.relogio.unref?.();
  }

  /** Confere os endereços desta máquina; se mudaram desde o último anúncio, anuncia de novo. Nunca lança. */
  conferir(): void {
    if (this.parado || !this.bonjour) return;
    try {
      const atuais = enderecosDoAnuncio((this.deps.lerInterfaces ?? networkInterfaces)());
      const nova = assinatura(atuais);
      if (nova === this.assinaturaPublicada) return;
      const primeira = this.assinaturaPublicada === null;
      this.assinaturaPublicada = nova;
      this.reanunciar(atuais, primeira);
    } catch (e: any) {
      this.aviso(e);
    }
  }

  /** O que o servidor responde AGORA a uma consulta pelo nome (a mesma leitura do `respondToQuery` da biblioteca). */
  respostaAoNome(): string[] {
    const server: any = (this.bonjour as any)?.server;
    if (!server) return [];
    return [...server.recordsFor(this.cfg.host, 'A'), ...server.recordsFor(this.cfg.host, 'AAAA')].map((r: any) => String(r.data));
  }

  private reanunciar(atuais: EnderecoDoAnuncio[], primeira: boolean): void {
    const server: any = (this.bonjour as any).server;
    const antes = this.publicados;
    if (!primeira)
      this.registro.warn(
        `mDNS: a rede deste servidor mudou (${listaDe(antes.map((e) => e.ip))} → ${listaDe(atuais.map((e) => e.ip))}) — anunciando ${this.cfg.host} de novo`,
      );
    // 1) O serviço anterior sai — sem isto a biblioteca seguia reenviando o pacote de quando publicou (o IP velho) por até 1 h.
    const anterior = this.servico;
    this.servico = undefined;
    if (anterior) {
      try {
        anterior.stop?.();
      } catch (e: any) {
        this.aviso(e);
      }
    }
    // 2) Os registros de endereço do nome saem do que o servidor responde — os do IP de antes também, mesmo sem IPv4 agora (a
    //    retirada da biblioteca só tira os tipos que a leitura de AGORA tem).
    server.unregister([
      { type: 'A', name: this.cfg.host },
      { type: 'AAAA', name: this.cfg.host },
    ]);
    // 3) O "adeus" (TTL 0) dos endereços que saíram: os PCs esquecem o IP velho sem esperar o fim do cache.
    const sairam = antes.filter((a) => !atuais.some((b) => b.familia === a.familia && b.ip === a.ip));
    if (sairam.length)
      server.mdns.respond(
        sairam.map((e) => ({ name: this.cfg.host, type: tipoDo(e), ttl: 0, data: e.ip })),
        (err: any) => (err ? this.aviso(err) : undefined),
      );
    this.publicados = [];
    // 4) Sem endereço nenhum agora: nada a anunciar — a próxima conferência publica quando a rede voltar.
    if (!atuais.length) {
      this.registro.warn(`mDNS: este servidor está sem endereço de rede agora — ${this.cfg.host} volta a ser anunciado quando a rede voltar`);
      return;
    }
    // 5) Publica de novo com os endereços de agora. Na troca, sem a sondagem: o nome era deste servidor um instante antes e o
    //    "adeus" que acabou de sair voltaria como "nome em uso" (a sondagem ouve as respostas da rede, inclusive as nossas).
    const svc: any = this.bonjour!.publish({ ...this.cfg, probe: primeira || !antes.length });
    this.servico = svc;
    this.publicados = atuais;
    // Antes logava "publicado" ANTES de saber: com conflito, o log dizia publicado e o servidor ficava invisível para o
    // KDS/Ponto. Agora só confirma no 'up' — e confere o que o nome passou a responder; sem 'up' em 15 s, avisa.
    svc?.on?.('up', () => {
      if (svc !== this.servico) return;
      const resposta = this.respostaAoNome();
      const esperada = atuais.map((e) => e.ip);
      const confere = resposta.length === esperada.length && esperada.every((ip) => resposta.includes(ip));
      if (!confere)
        this.registro.warn(
          `mDNS: ${this.cfg.host} responde ${listaDe(resposta)}, mas os endereços deste servidor são ${listaDe(esperada)} — confira a rede`,
        );
      else if (primeira) this.registro.log(`mDNS publicado: "${this.cfg.name}" _regem._tcp em ${this.cfg.host}:${this.cfg.port} (${listaDe(resposta)})`);
      else this.registro.log(`mDNS: ${this.cfg.host} agora responde ${listaDe(resposta)}`);
    });
    setTimeout(() => {
      if (svc === this.servico && !svc?.published)
        this.registro.warn(
          `mDNS NÃO anunciado em 15 s ("${this.cfg.name}") — nome em uso na rede ou mDNS bloqueado; KDS/Ponto não acharão o servidor sozinhos`,
        );
    }, 15_000).unref?.();
  }

  /** Para de conferir e tira o anúncio do ar (o "adeus" sai pela biblioteca). Nunca lança. */
  parar(): void {
    this.parado = true;
    if (this.relogio) clearInterval(this.relogio);
    this.relogio = undefined;
    this.servico = undefined; // o "up" e o aviso dos 15 s de um anúncio que já saiu não dizem mais nada
    try {
      this.bonjour?.unpublishAll();
      this.bonjour?.destroy();
    } catch {
      /* ignore */
    }
  }
}
