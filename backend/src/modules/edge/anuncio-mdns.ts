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

// EDGE-R2-26 (auditoria do Edge R2, PDF cdf7a7e3): o `Registry.publish` do bonjour-service 1.4.3 SONDA o nome antes de anunciar e,
// se alguém responde por ele (o anúncio antigo da mesma máquina, mesmo IP, ainda no ar — a API reiniciada antes de o processo velho
// sair), PARA o serviço novo (`service.stop()`, só um `console.log` de "Service name is already in use") e nunca tenta de novo: com o
// antigo fora do ar, ninguém mais anunciava `regem.local`. Agora o anúncio separa os endereços OBSERVADOS (os desta máquina) da
// publicação CONFIRMADA (o 'up' da biblioteca); o serviço parado pela sondagem (o nosso, ainda o atual, com `activated` false sem ter
// publicado) é sondado de novo com espera progressiva — 10 s, 20 s, 40 s… até 5 min — enquanto o nome estiver ocupado.
/** A 1ª espera depois de o nome aparecer ocupado; dobra a cada nova recusa, até `ESPERA_MAXIMA_DO_NOME_MS`. */
export const ESPERA_INICIAL_DO_NOME_MS = 10_000;
export const ESPERA_MAXIMA_DO_NOME_MS = 5 * 60_000;
/** A espera antes da `n`-ésima nova sondagem (n ≥ 1). */
export function esperaDoNome(n: number): number {
  return Math.min(ESPERA_MAXIMA_DO_NOME_MS, ESPERA_INICIAL_DO_NOME_MS * 2 ** Math.max(0, Math.min(n - 1, 20)));
}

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
  /** Os endereços da publicação CONFIRMADA (o 'up' da biblioteca); vazio = nada no ar (sem rede ainda, ou o nome ocupado). */
  private publicados: EnderecoDoAnuncio[] = [];
  /** Os endereços OBSERVADOS desta máquina — os do último pedido de publicação (EDGE-R2-26: não é o que está no ar). */
  private observados: EnderecoDoAnuncio[] = [];
  private assinaturaPublicada: string | null = null;
  private relogio?: NodeJS.Timeout;
  private ultimoAviso = 0;
  private parado = false;
  /** EDGE-R2-26: quantas vezes seguidas a sondagem achou o nome ocupado, e a nova sondagem já marcada. */
  private recusasDoNome = 0;
  private novaSondagem?: NodeJS.Timeout;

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
      if (nova === this.assinaturaPublicada) {
        this.conferirONome();
        return;
      }
      const primeira = this.assinaturaPublicada === null;
      this.assinaturaPublicada = nova;
      this.reanunciar(atuais, primeira);
    } catch (e: any) {
      this.aviso(e);
    }
  }

  /**
   * EDGE-R2-26: o serviço atual foi PARADO pela sondagem da biblioteca (nome ocupado: `activated` false sem ter publicado — nós só
   * paramos um serviço depois de tirá-lo de `this.servico`)? Marca a nova sondagem, com a espera progressiva. Nunca lança.
   */
  private conferirONome(): void {
    const svc = this.servico;
    if (this.parado || !svc || svc.published || svc.activated !== false || this.novaSondagem) return;
    this.recusasDoNome++;
    const espera = esperaDoNome(this.recusasDoNome);
    // O aviso na 1ª recusa e, depois, de hora em hora (com a espera no máximo, 12 recusas ≈ 1 h): o log não enche.
    if (this.recusasDoNome === 1 || this.recusasDoNome % 12 === 0)
      this.registro.warn(
        `mDNS: o nome "${this.cfg.name}" está em uso na rede (outro anúncio responde por ele — o processo anterior desta API ainda no ar?) — ` +
          `${this.cfg.host} não está anunciado; sondando de novo em ${Math.round(espera / 1000)} s (${this.recusasDoNome}ª recusa)`,
      );
    this.novaSondagem = setTimeout(() => {
      this.novaSondagem = undefined;
      // A rede mudou no meio (outro anúncio já foi pedido) ou o anúncio parou: esta sondagem não vale mais.
      if (this.parado || svc !== this.servico) return;
      try {
        this.publicar(this.observados, true, true);
      } catch (e: any) {
        this.aviso(e);
      }
    }, espera);
    this.novaSondagem.unref?.();
  }

  /** O que o servidor responde AGORA a uma consulta pelo nome (a mesma leitura do `respondToQuery` da biblioteca). */
  respostaAoNome(): string[] {
    const server: any = (this.bonjour as any)?.server;
    if (!server) return [];
    return [...server.recordsFor(this.cfg.host, 'A'), ...server.recordsFor(this.cfg.host, 'AAAA')].map((r: any) => String(r.data));
  }

  private reanunciar(atuais: EnderecoDoAnuncio[], primeira: boolean): void {
    const server: any = (this.bonjour as any).server;
    // Só o que estava CONFIRMADO no ar sai com o "adeus" e dispensa a sondagem (EDGE-R2-26: o pedido recusado não conta).
    const antes = this.publicados;
    // Uma nova sondagem marcada para o anúncio de antes não vale mais: este pedido a substitui (e a contagem recomeça).
    if (this.novaSondagem) clearTimeout(this.novaSondagem);
    this.novaSondagem = undefined;
    this.recusasDoNome = 0;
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
    this.observados = atuais;
    // 4) Sem endereço nenhum agora: nada a anunciar — a próxima conferência publica quando a rede voltar.
    if (!atuais.length) {
      this.registro.warn(`mDNS: este servidor está sem endereço de rede agora — ${this.cfg.host} volta a ser anunciado quando a rede voltar`);
      return;
    }
    // 5) Publica de novo com os endereços de agora. Na troca, sem a sondagem: o nome era deste servidor um instante antes e o
    //    "adeus" que acabou de sair voltaria como "nome em uso" (a sondagem ouve as respostas da rede, inclusive as nossas). Sem
    //    publicação confirmada antes (a 1ª, a rede que voltou, o nome que estava ocupado), com a sondagem.
    this.publicar(atuais, primeira || !antes.length, primeira);
  }

  /** Pede a publicação com `atuais` e acompanha: o 'up' confirma; a sondagem que acha o nome ocupado marca uma nova (EDGE-R2-26). */
  private publicar(atuais: EnderecoDoAnuncio[], sondar: boolean, comoNovo: boolean): void {
    const svc: any = this.bonjour!.publish({ ...this.cfg, probe: sondar });
    this.servico = svc;
    this.observados = atuais;
    // Antes logava "publicado" ANTES de saber: com conflito, o log dizia publicado e o servidor ficava invisível para o
    // KDS/Ponto. Agora só confirma no 'up' — e confere o que o nome passou a responder; sem 'up' em 15 s, avisa.
    svc?.on?.('up', () => {
      if (svc !== this.servico) return;
      // EDGE-R2-26: só agora os endereços estão NO AR (os do "adeus" na próxima troca e os que dispensam a sondagem).
      this.publicados = atuais;
      const depoisDeRecusa = this.recusasDoNome > 0;
      this.recusasDoNome = 0;
      const resposta = this.respostaAoNome();
      const esperada = atuais.map((e) => e.ip);
      const confere = resposta.length === esperada.length && esperada.every((ip) => resposta.includes(ip));
      if (!confere)
        this.registro.warn(
          `mDNS: ${this.cfg.host} responde ${listaDe(resposta)}, mas os endereços deste servidor são ${listaDe(esperada)} — confira a rede`,
        );
      else if (comoNovo || depoisDeRecusa)
        this.registro.log(
          `mDNS publicado: "${this.cfg.name}" _regem._tcp em ${this.cfg.host}:${this.cfg.port} (${listaDe(resposta)})` +
            (depoisDeRecusa ? ' — o nome ficou livre' : ''),
        );
      else this.registro.log(`mDNS: ${this.cfg.host} agora responde ${listaDe(resposta)}`);
    });
    setTimeout(() => {
      if (svc !== this.servico || svc?.published) return;
      // Parado pela sondagem (nome ocupado): a nova sondagem (com o aviso dela) — não espera a próxima conferência.
      if (svc?.activated === false) return this.conferirONome();
      this.registro.warn(
        `mDNS NÃO anunciado em 15 s ("${this.cfg.name}") — mDNS bloqueado na rede?; KDS/Ponto não acharão o servidor sozinhos`,
      );
    }, 15_000).unref?.();
  }

  /** Para de conferir e tira o anúncio do ar (o "adeus" sai pela biblioteca). Nunca lança. */
  parar(): void {
    this.parado = true;
    if (this.relogio) clearInterval(this.relogio);
    this.relogio = undefined;
    if (this.novaSondagem) clearTimeout(this.novaSondagem);
    this.novaSondagem = undefined;
    this.servico = undefined; // o "up" e o aviso dos 15 s de um anúncio que já saiu não dizem mais nada
    try {
      this.bonjour?.unpublishAll();
      this.bonjour?.destroy();
    } catch {
      /* ignore */
    }
  }
}
