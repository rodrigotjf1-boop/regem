import { ehServidorLocal } from '../../common/modo';
import { inicioDoPeriodo } from '../../common/fuso-sql';
import { dataHoraNoFuso, FUSO_OPERACAO, hojeISO } from '../../common/data';
import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { AniversarioService } from '../aniversario/aniversario.service';
import { ClubeAlbumService } from '../clube/clube-album.service';
import { ClubeMetaService } from '../clube/clube-meta.service';
import { createHmac, createHash, randomBytes, randomInt } from 'crypto';

// SHA-256 do código OTP (o banco só guarda o hash; comparação hash-com-hash).
const hashOtp = (codigo: string) => createHash('sha256').update(codigo.trim()).digest('hex');
import { and, desc, eq, sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { Cron } from '@nestjs/schedule';
import { geocode, montarEndereco } from '../../common/geocode';
import {
  cardapioConfig,
  cashbackMovimento,
  cashbackVale,
  cliente,
  clienteEndereco,
  clienteLink,
  clienteOtp,
  fidelidadePonto,
  fidelidadeResgate,
  integracao,
  pedidoExterno,
  pedidoNotificacao,
  whatsappMensagem,
} from '../../db/schema';
import { inArray } from 'drizzle-orm';
import { formasNoCadastro, telefoneCadastro } from '../../common/telefone-chave';
import { assinarCliente, verificarCliente } from './cliente-token';
import { PedidoEmAndamentoError, esquecerCliente } from './esquecer-cliente';
import { definirNoPerfil, promocoesDoPerfil } from '../cardapio/promocoes-cardapio';
import { itensParaPedirDeNovo } from '../cardapio/pedir-de-novo';
import { exigirBooleano } from '../../common/exigir';
import { segredoDoRoboOk } from '../../common/segredo-robo';
import { SegmentoImport, mapearTabela, nomeUtil, parseCsvClientes, segmentoPeloArquivo } from './importar-planilha';
import { lerXlsx } from './ler-xlsx';
import { escreverCsv, escreverXlsx } from '../../common/escrever-planilha';
import { linhasDeDesconto } from '../../common/desconto-da-fidelidade';
import { pedidoSemCusto } from '../delivery/valor-na-porta';
import { JanelaPorChave } from '../../common/janela-por-chave';
import { fetchNoIpConferido, urlPublicaSegura } from '../../common/ssrf-guard';
import { AtendimentoService } from '../atendimento/atendimento.service';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { ehChaveDeTeste, ehChaveDoChat, ehChaveDoComentario, ehChaveDoDirect, ehChaveDoMessenger } from '../../common/conversa-do-robo';
import { LINHA_DO_LINK, gravarUmaVezPorFala, testeDaChave } from '../atendimento/teste-do-atendente';
import { AuthUser } from '../../auth/auth-user';
import PDFDocument = require('pdfkit');
import { lerPedidoDePrivacidade } from '../perfil-cliente/escolhas-do-cliente';
import { conferirSegmentoDoPerfil, sqlSegmentoDoPerfil } from '../../common/segmentos-do-perfil';
import { gravarPrivacidade, lerPrivacidade } from '../perfil-cliente/privacidade-do-cliente';
import { ehEmpresaDeAvaliacao } from '../../common/avaliacao-do-atendente';

/* eslint-disable @typescript-eslint/no-explicit-any */
const soDigitos = (s?: string) => (s ?? '').replace(/\D/g, '');
const OTP_MIN = 5; // validade do código em minutos
const OTP_MAX_TENTATIVAS = 5; // palpites por código
const OTP_INTERVALO_SEG = 60; // um código novo por telefone a cada minuto
const OTP_POR_TELEFONE = 5; // códigos novos por telefone…
const OTP_JANELA_MS = 15 * 60 * 1000; // …a cada 15 minutos

// ===== Import de contatos (.vcf / vCard) =====
// Normalização ÚNICA do import: só dígitos e, se vier com DDI 55 (len>11), remove — alinha
// com delivery.normTel e o formato dominante da base (DDD+numero, 10-11). Inválido → ''.
function normTelImport(raw?: string): string {
  let d = String(raw ?? '').replace(/\D/g, '');
  if (d.length > 11 && d.startsWith('55')) d = d.slice(2);
  return d.length === 10 || d.length === 11 ? d : '';
}

// Teto de contatos por importação (prévia e commit): o .vcf entra por upload de 2 MB, mas
// o commit é JSON (corpo ~10 MB) e um cliente malicioso poderia mandar centenas de milhares
// de linhas. 5000 cobre bases reais de PME com folga; acima disso, importar em partes.
const IMPORT_MAX = 5000;
// Planilha (ex.: Anota Aí): a prévia aceita o arquivo inteiro; a gravação segue em partes
// de IMPORT_MAX (a tela divide).
const PLANILHA_MAX = 30000;
const SEGMENTOS_IMPORT: SegmentoImport[] = ['ativo', 'inativo', 'potencial'];
const FONTES_IMPORT = ['anotaai'];

// Decodifica QUOTED-PRINTABLE (=C3=A9 → bytes) respeitando o CHARSET declarado:
// UTF-8 (padrão dos exports Android/iOS) e ISO-8859-1/Windows-1252 (exports legados,
// onde 'é' seria =E9 num único byte). Sem tratar o charset, latin1 vira mojibake.
function decodeQP(s: string, charset?: string): string {
  const semSoft = s.replace(/=\r?\n/g, '');
  const bytes: number[] = [];
  for (let i = 0; i < semSoft.length; i++) {
    if (semSoft[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(semSoft.substr(i + 1, 2))) {
      bytes.push(parseInt(semSoft.substr(i + 1, 2), 16));
      i += 2;
    } else {
      bytes.push(semSoft.charCodeAt(i) & 0xff);
    }
  }
  const cs = String(charset ?? '').toUpperCase();
  // latin1 do Node cobre ISO-8859-1; Windows-1252 é aproximado (difere só em 0x80–0x9F,
  // raríssimo em nomes) — bom o bastante e melhor que decodificar como UTF-8.
  const latin = /8859-1|LATIN1|WINDOWS-125[02]|CP125[02]/.test(cs);
  try {
    return Buffer.from(bytes).toString(latin ? 'latin1' : 'utf8');
  } catch {
    return semSoft;
  }
}

// Parser de vCard (2.1/3.0/4.0) — extrai nome + 1 telefone (prefere CELULAR VÁLIDO) por
// contato. Trata folding (RFC, linha continuada com espaço/TAB), soft line break do
// QUOTED-PRINTABLE do vCard 2.1 (linha do VALOR termina em '=' e continua na próxima
// SEM espaço), item1.TEL, params TYPE= e CHARSET=.
function parseVcf(texto: string): { nome: string; telefoneRaw: string }[] {
  // Unfolding RFC (3.0/4.0): linha continuada começa com espaço/TAB → junta na anterior.
  const unfolded = String(texto ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\n[ \t]/g, '');
  const cards = unfolded.split(/BEGIN:VCARD/i).slice(1);
  const out: { nome: string; telefoneRaw: string }[] = [];
  for (const card of cards) {
    const body = card.split(/END:VCARD/i)[0] ?? '';
    const linhas = body.split('\n');
    let fn = '';
    let nStruct = '';
    const tels: { value: string; cell: boolean }[] = [];
    for (let i = 0; i < linhas.length; i++) {
      const line = linhas[i];
      const idx = line.indexOf(':');
      if (idx < 0) continue;
      const left = line.slice(0, idx);
      let value = line.slice(idx + 1);
      const segs = left.split(';');
      const prop = (segs[0].split('.').pop() ?? '').toUpperCase(); // item1.TEL → TEL
      const params = segs.slice(1).map((p) => p.toUpperCase());
      const isQP = params.some((p) => p.includes('QUOTED-PRINTABLE'));
      // Soft line break do QP (2.1): valor termina em '=' → junta as próximas linhas
      // físicas (que não têm ':', logo seriam descartadas) até fechar a sequência.
      if (isQP) {
        while (/=\s*$/.test(value) && i + 1 < linhas.length) {
          value = value.replace(/=\s*$/, '') + linhas[++i];
        }
        const charset = (params.find((p) => p.startsWith('CHARSET=')) ?? '').slice(8);
        value = decodeQP(value, charset);
      }
      if (prop === 'FN') fn = value.trim();
      else if (prop === 'N' && !nStruct) nStruct = value;
      else if (prop === 'TEL')
        tels.push({ value, cell: params.some((p) => p.includes('CELL') || p.includes('MOBILE')) });
    }
    let nome = fn;
    if (!nome && nStruct) {
      const [sobrenome, prenome] = nStruct.split(';');
      nome = [prenome, sobrenome].filter(Boolean).join(' ').trim();
    }
    // Escolhe o telefone que de fato NORMALIZA (não perde o contato quando o 1º CELL é
    // um número curto/inválido mas há outro TEL válido). Cai no comportamento antigo
    // (1º CELL, senão 1º TEL) só quando nenhum valida — aí sobe como inválido na contagem.
    const escolhido =
      (tels.find((t) => t.cell && normTelImport(t.value)) ||
        tels.find((t) => normTelImport(t.value)) ||
        tels.find((t) => t.cell) ||
        tels[0])?.value ?? '';
    out.push({ nome: (nome ?? '').trim().slice(0, 120), telefoneRaw: escolhido });
  }
  return out;
}

@Injectable()
export class ClienteService {
  private readonly logger = new Logger('ClienteOtp');
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly atendimento: AtendimentoService,
    private readonly auditoria: AuditoriaService,
    // Aniversário (Onda 3, mig 357). Opcional: os testes montam sem ele (uma instância só com o banco).
    @Optional() private readonly aniversarioInj?: AniversarioService,
    // O álbum de selos do Clube (A2, mig 479): o módulo do Clube é global e só da nuvem — opcional aqui.
    @Optional() private readonly album?: ClubeAlbumService,
    @Optional() private readonly meta?: ClubeMetaService,
  ) {}

  /** O teto de códigos novos por telefone (por loja): quem chama de vários IPs não passa dele. */
  private readonly codigosPorTelefone = new JanelaPorChave(OTP_POR_TELEFONE, OTP_JANELA_MS);

  private aniversarioLocal?: AniversarioService;
  private get aniversario(): AniversarioService {
    return this.aniversarioInj ?? (this.aniversarioLocal ??= new AniversarioService(this.db, this.auditoria));
  }

  // Resolve o webhook do n8n: prefere a integração n8n da loja (por tenant, com
  // secret p/ HMAC); cai no OTP_WEBHOOK_URL global se a loja não tiver integração.
  private async resolverWebhook(
    tenantId: string,
  ): Promise<{ url: string; secret?: string } | null> {
    // A avaliação do atendente (Q1, `common/avaliacao-do-atendente.ts`): a empresa de avaliação não tem n8n — sem destino, nada
    // sai (o global iria ao telefone simulado).
    if (ehEmpresaDeAvaliacao(tenantId)) return null;
    const [row] = await this.db
      .select({
        ativo: integracao.ativo,
        merchantId: integracao.merchantId,
        clientSecret: integracao.clientSecret,
      })
      .from(integracao)
      .where(and(eq(integracao.tenantId, tenantId), eq(integracao.canal, 'n8n')));
    if (row?.ativo && row.merchantId)
      return { url: row.merchantId, secret: row.clientSecret ?? undefined };
    const env = process.env.OTP_WEBHOOK_URL;
    return env ? { url: env } : null;
  }

  // Dispara o webhook do n8n com log do resultado. Devolve true só se 2xx.
  // Assina com HMAC-SHA256 (X-Regem-Signature) quando há secret, igual ao status.
  private async dispararWebhook(
    url: string,
    payload: any,
    secret?: string,
  ): Promise<boolean> {
    try {
      // Anti-SSRF: a URL pode vir do lojista (integração n8n) — bloqueia interno.
      if (!(await urlPublicaSegura(url))) {
        this.logger.error(`webhook OTP bloqueado (URL não-pública): ${String(url).slice(0, 80)}`);
        return false;
      }
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 8000);
      const body = JSON.stringify(payload);
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (secret)
        headers['X-Regem-Signature'] = createHmac('sha256', secret).update(body).digest('hex');
      // `redirect: 'manual'`: a trava acima confere só o endereço cadastrado; um redirecionamento do
      // destino levaria o aviso (e a assinatura) para a rede interna sem passar por ela.
      const res = await fetchNoIpConferido(url, { method: 'POST', headers, body, signal: ctrl.signal });
      clearTimeout(t);
      if (!res.ok) {
        const b = await res.text().catch(() => '');
        this.logger.error(`webhook ${res.status}: ${b.slice(0, 200)}`);
        return false;
      }
      this.logger.log(`webhook OK (${res.status})`);
      return true;
    } catch (e: any) {
      this.logger.error(`webhook falhou: ${e?.message ?? e}`);
      return false;
    }
  }

  // Dispara um evento genérico no webhook do n8n da loja (ex.: 'chegando' do
  // entregador). Reusa a resolução (integração da loja / OTP_WEBHOOK_URL), HMAC e
  // anti-SSRF. Devolve true só se 2xx.
  async enviarEventoWebhook(tenantId: string, payload: any): Promise<boolean> {
    const wh = await this.resolverWebhook(tenantId);
    if (!wh) return false;
    const enriquecido = await this.enriquecerCanal(tenantId, payload);
    return this.dispararWebhook(wh.url, enriquecido, wh.secret);
  }

  // Anexa o canal ao payload do webhook: no EVOLUTION não muda nada (segue como hoje). Na API OFICIAL adiciona
  // phoneNumberId + janelaAberta para o fluxo n8n decidir entre texto e nada. ⚠️ A janela aqui compara o telefone por
  // igualdade (o pedido sem o 55, a conversa com) e quase nunca abre — por isso, na loja oficial, o "chegando" já não
  // passa por aqui (DeliveryService.avisarChegada, ERR-341) e o rastreio vai no aviso "saiu para entrega" pela oficial
  // (ERR-337). NÃO corrigir só esta conta: o n8n passaria a mandar em dobro, por fora da API (o eco do ERR-332).
  // Não bloqueia o envio se algo falhar.
  private async enriquecerCanal(tenantId: string, payload: any): Promise<any> {
    try {
      const tel = soDigitos(payload?.telefone);
      if (!tel) return payload;
      const [cfg] = await this.db
        .select({ provedor: cardapioConfig.provedor, waCloudPhoneId: cardapioConfig.waCloudPhoneId })
        .from(cardapioConfig)
        .where(eq(cardapioConfig.tenantId, tenantId));
      if (cfg?.provedor !== 'cloud' || !cfg.waCloudPhoneId) return payload; // Evolution: como hoje
      const [ult] = await this.db
        .select({ criadoEm: whatsappMensagem.criadoEm })
        .from(whatsappMensagem)
        .where(and(eq(whatsappMensagem.tenantId, tenantId), eq(whatsappMensagem.telefone, tel), eq(whatsappMensagem.direcao, 'entrada')))
        .orderBy(desc(whatsappMensagem.criadoEm))
        .limit(1);
      const janelaAberta = ult?.criadoEm ? Date.now() - new Date(ult.criadoEm as any).getTime() < 24 * 60 * 60 * 1000 : false;
      return { ...payload, provedor: 'cloud', phoneNumberId: cfg.waCloudPhoneId, conversaIniciada: !!ult, janelaAberta };
    } catch {
      return payload;
    }
  }

  // Teste do webhook (presidente) — mostra exatamente o que o n8n responde.
  async testarWebhook(tenantId: string, telefone?: string) {
    const wh = await this.resolverWebhook(tenantId);
    if (!wh)
      return {
        configurado: false,
        msg: 'Nenhum webhook n8n configurado (integração da loja nem OTP_WEBHOOK_URL).',
      };
    // A MESMA trava anti-SSRF do envio de verdade: este teste devolve o que o destino respondeu, então
    // sem ela qualquer presidente lia a rede interna da nuvem cadastrando um endereço interno.
    if (!(await urlPublicaSegura(wh.url))) {
      this.logger.warn(`teste do webhook bloqueado (URL não-pública): ${String(wh.url).slice(0, 80)}`);
      return {
        configurado: true,
        ok: false,
        erro: 'O endereço do webhook foi bloqueado: ele não é um endereço público da internet.',
      };
    }
    const tel = telefoneCadastro(telefone) || '21999999999';
    const whats = tel.length <= 11 ? `55${tel}` : tel; // DDD 55 (RS) não é o código do país
    try {
      const body = JSON.stringify({
        evento: 'otp',
        telefone: tel,
        telefoneWhatsapp: whats,
        codigo: '123456',
        loja: 'Teste Regem',
        teste: true,
        tenantId,
      });
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (wh.secret)
        headers['X-Regem-Signature'] = createHmac('sha256', wh.secret).update(body).digest('hex');
      const res = await fetchNoIpConferido(wh.url, {
        method: 'POST',
        headers,
        body,
        signal: AbortSignal.timeout(8000),
      });
      const resp = await res.text().catch(() => '');
      return {
        configurado: true,
        url: wh.url.replace(/\/[^/]+$/, '/…'),
        status: res.status,
        ok: res.ok,
        resposta: resp.slice(0, 400),
      };
    } catch (e: any) {
      return { configurado: true, erro: e?.message ?? String(e) };
    }
  }

  // Token do cardápio → tenant da loja (endpoints são públicos).
  /**
   * O link do cliente pedido na conversa de TESTE do atendente (mig 382): a linha 'sistema' (uma por fala do "cliente") na
   * conversa de teste, só quando ela é da empresa do cardápio. Nunca rejeita — a rota recusa (400) de qualquer jeito.
   */
  private async linkNoTeste(cardapioToken: string, chave: unknown): Promise<void> {
    try {
      const [tenantId, teste] = await Promise.all([this.tenantDoCardapio(cardapioToken), testeDaChave(this.db, chave)]);
      if (teste && teste.tenantId === tenantId) await gravarUmaVezPorFala(this.db, teste, LINHA_DO_LINK.texto, LINHA_DO_LINK.simulado);
    } catch (e: any) {
      this.logger.warn(`link do cliente no teste do atendente: linha não gravada (${e?.message ?? e})`);
    }
  }

  private async tenantDoCardapio(cardapioToken: string): Promise<string> {
    const [cfg] = await this.db
      .select({ tenantId: cardapioConfig.tenantId, ativo: cardapioConfig.ativo })
      .from(cardapioConfig)
      .where(eq(cardapioConfig.token, cardapioToken));
    if (!cfg || !cfg.ativo) throw new NotFoundException('Cardápio indisponível.');
    return cfg.tenantId;
  }

  // Valida o token do cliente contra o tenant da loja (evita usar em outra loja).
  private async clienteDoToken(cardapioToken: string, clienteToken?: string) {
    const tenantId = await this.tenantDoCardapio(cardapioToken);
    const v = verificarCliente(clienteToken);
    if (!v || v.tenant !== tenantId)
      throw new UnauthorizedException('Sessão de cliente inválida.');
    const [c] = await this.db
      .select()
      .from(cliente)
      .where(and(eq(cliente.id, v.cli), eq(cliente.tenantId, tenantId)));
    if (!c) throw new UnauthorizedException('Cliente não encontrado.');
    return c;
  }

  // Notificações in-app de status do pedido (aba Pedidos do cardápio). Só do próprio
  // cliente (link mágico). Mais recentes primeiro; não lidas contam para o badge.
  async notificacoes(cardapioToken: string, clienteToken?: string) {
    const c = await this.clienteDoToken(cardapioToken, clienteToken);
    const linhas = await this.db
      .select()
      .from(pedidoNotificacao)
      .where(and(eq(pedidoNotificacao.tenantId, c.tenantId), eq(pedidoNotificacao.clienteId, c.id)))
      .orderBy(desc(pedidoNotificacao.criadoEm))
      .limit(50);
    return {
      naoLidas: linhas.filter((l) => !l.lida).length,
      itens: linhas.map((l) => ({
        id: l.id,
        pedidoId: l.pedidoExternoId,
        evento: l.evento,
        titulo: l.titulo,
        texto: l.texto,
        rastreioUrl: l.rastreioUrl,
        lida: l.lida,
        em: l.criadoEm,
      })),
    };
  }

  // Marca notificações como lidas (as informadas, ou todas do cliente). Escopo do cliente.
  async marcarNotificacoesLidas(cardapioToken: string, clienteToken?: string, ids?: string[]) {
    const c = await this.clienteDoToken(cardapioToken, clienteToken);
    const alvo = Array.isArray(ids) ? ids.filter(Boolean) : null;
    const base = and(eq(pedidoNotificacao.tenantId, c.tenantId), eq(pedidoNotificacao.clienteId, c.id));
    await this.db
      .update(pedidoNotificacao)
      .set({ lida: true })
      .where(alvo && alvo.length ? and(base, inArray(pedidoNotificacao.id, alvo)) : base);
    return { ok: true };
  }

  private async enderecosDe(clienteId: string) {
    return this.db
      .select()
      .from(clienteEndereco)
      .where(eq(clienteEndereco.clienteId, clienteId))
      .orderBy(desc(clienteEndereco.principal), desc(clienteEndereco.criadoEm));
  }

  // Busca autenticada (gestor) por telefone — autopreenchimento do "Novo pedido"
  // no Delivery. Devolve o cliente + endereços salvos (1:N), ou null.
  async buscarPorTelefone(tenantId: string, telefone: string) {
    const tel = (telefone ?? '').replace(/\D/g, '');
    if (tel.length < 8) return null;
    const [c] = await this.db
      .select()
      .from(cliente)
      .where(and(eq(cliente.tenantId, tenantId), eq(cliente.telefone, tel)));
    if (!c) return null;
    return {
      cliente: { id: c.id, nome: c.nome, telefone: c.telefone },
      enderecos: await this.enderecosDe(c.id),
    };
  }

  // Acha (ou cria) o cliente pelo telefone. Quem chama aqui NÃO provou ser o dono do número
  // (cardápio anônimo, robô com o nome do perfil do WhatsApp): o nome só entra num cadastro sem
  // nome — nunca troca o de um cliente que já existe (ERR-316). Trocar é com o código (OTP).
  private async acharOuCriarCliente(tenantId: string, telefone?: string, nome?: string) {
    const tel = telefoneCadastro(telefone); // sem o 55, como o cadastro guarda (ERR-135)
    if (tel.length < 10) throw new BadRequestException('Telefone inválido.');
    let c = await this.cadastroPorTelefone(tenantId, tel);
    if (!c) {
      [c] = await this.db
        .insert(cliente)
        .values({ tenantId, telefone: tel, nome: nome?.trim() || null, consentimentoLgpd: true })
        .returning();
    } else if (nome?.trim() && !c.nome?.trim()) {
      [c] = await this.db
        .update(cliente)
        .set({ nome: nome.trim(), atualizadoEm: new Date() })
        .where(eq(cliente.id, c.id))
        .returning();
    }
    return c;
  }

  /**
   * O cadastro deste telefone (já como o cadastro guarda, sem o 55): o de hoje ou o que o cardápio
   * gravou COM o 55 antes da correção (ERR-135) — o sem 55 primeiro, depois o mais antigo. Nunca
   * casa por nono dígito: aqui é identidade, não bloqueio.
   */
  private async cadastroPorTelefone(tenantId: string, tel: string) {
    const [c] = await this.db
      .select()
      .from(cliente)
      .where(and(eq(cliente.tenantId, tenantId), inArray(cliente.telefone, formasNoCadastro(tel))))
      .orderBy(sql`(${cliente.telefone} = ${tel}) desc`, cliente.criadoEm)
      .limit(1);
    return c ?? null;
  }

  // ===== Import de contatos (.vcf) → base própria =====
  // Prévia: parseia o .vcf, normaliza/dedup por telefone e marca quais já existem na base.
  async previewVcf(tenantId: string, texto: string) {
    if (!/BEGIN:VCARD/i.test(String(texto ?? '')))
      throw new BadRequestException('Arquivo não parece um .vcf de contatos.');
    const brutos = parseVcf(texto);
    const porTel = new Map<string, { nome: string; telefone: string }>();
    let invalidos = 0;
    for (const b of brutos) {
      const tel = normTelImport(b.telefoneRaw);
      if (!tel) {
        invalidos++;
        continue;
      }
      const atual = porTel.get(tel);
      if (!atual) porTel.set(tel, { nome: b.nome, telefone: tel });
      else if (!atual.nome && b.nome) atual.nome = b.nome;
    }
    const contatos = [...porTel.values()];
    const existentes = await this.telefonesExistentes(tenantId, contatos.map((c) => c.telefone));
    const marcados = contatos.map((c) => ({ ...c, novo: !existentes.has(c.telefone) }));
    const novos = marcados.filter((c) => c.novo).length;
    return {
      total: brutos.length,
      validos: contatos.length,
      invalidos,
      novos,
      jaExistem: contatos.length - novos,
      limite: IMPORT_MAX,
      truncado: contatos.length > IMPORT_MAX,
      contatos: marcados.slice(0, IMPORT_MAX),
    };
  }

  // Telefones já na base para um conjunto de números NORMALIZADOS (sem DDI 55). Consulta
  // as duas formas (com e sem 55), porque a base mistura os dois — cardápio grava como
  // veio (soDigitos) e pode ter 55; o import tira o 55. Retorna um Set normalizado, para
  // a comparação e o dedup baterem no MESMO formato (senão o mesmo número entraria de novo
  // → duplicado + disparo dobrado de campanha). Escopo por tenant.
  private async telefonesExistentes(tenantId: string, tels: string[]): Promise<Set<string>> {
    const existentes = new Set<string>();
    const unicos = [...new Set(tels.filter(Boolean))];
    for (let i = 0; i < unicos.length; i += 500) {
      const fatia = unicos.slice(i, i + 500);
      const formas = fatia.flatMap((t) => [t, `55${t}`]);
      if (!formas.length) continue;
      const rows = await this.db
        .select({ telefone: cliente.telefone })
        .from(cliente)
        .where(and(eq(cliente.tenantId, tenantId), inArray(cliente.telefone, formas)));
      rows.forEach((r) => {
        const n = normTelImport(r.telefone ?? undefined);
        if (n) existentes.add(n);
      });
    }
    return existentes;
  }

  // Prévia de PLANILHA CSV (ex.: clientes da Anota Aí). Mesmo contrato da prévia do .vcf
  // (a tela reaproveita a revisão e o commit), com o segmento e os dados da base de origem.
  // Teto maior que o do .vcf (a aba de inativos da Anota Aí passa de 13 mil): a prévia
  // devolve tudo e a TELA grava em partes de IMPORT_MAX.
  async previewPlanilha(
    tenantId: string,
    buffer: Buffer,
    opts: { nomeArquivo?: string; segmento?: string; fonte?: string } = {},
  ) {
    const nome = String(opts.nomeArquivo ?? '').toLowerCase();
    // PDF é layout de impressão (colunas viram texto corrido) e o .xls antigo é binário:
    // não dá para ler com segurança — a Anota Aí exporta Excel (.xlsx) e CSV no mesmo menu.
    if (/\.(xls|pdf)$/.test(nome) || buffer.subarray(0, 4).toString('latin1') === '%PDF') {
      throw new BadRequestException(
        'Envie em Excel (.xlsx) ou CSV. Na Anota Aí: Relatórios → Clientes → Exportar → Excel ou CSV.',
      );
    }
    let parsed: ReturnType<typeof parseCsvClientes>;
    try {
      if (buffer.subarray(0, 2).toString('latin1') === 'PK') {
        parsed = mapearTabela(lerXlsx(buffer)); // Excel (.xlsx)
      } else {
        // CSV: UTF-8 por padrão; em Latin-1/Windows-1252 (acentos viram \uFFFD), relê assim.
        let texto = buffer.toString('utf8');
        if (texto.includes('\uFFFD')) texto = buffer.toString('latin1');
        parsed = parseCsvClientes(texto);
      }
    } catch (e: any) {
      throw new BadRequestException(e?.message ?? 'Não consegui ler a planilha.');
    }
    if (parsed.linhas.length > PLANILHA_MAX) {
      throw new BadRequestException(`Máximo de ${PLANILHA_MAX} linhas por arquivo. Divida a planilha.`);
    }
    const segmento =
      (SEGMENTOS_IMPORT.includes(opts.segmento as SegmentoImport) ? (opts.segmento as SegmentoImport) : null) ??
      segmentoPeloArquivo(opts.nomeArquivo ?? '');
    const fonte = FONTES_IMPORT.includes(String(opts.fonte)) ? String(opts.fonte) : 'anotaai';

    type C = { nome: string; telefone: string; pedidos: number | null; diasInatividade: number | null };
    const porTel = new Map<string, C>();
    let invalidos = 0;
    let semNome = 0;
    for (const l of parsed.linhas) {
      // Identidade = telefone; WhatsApp só quando o telefone não serve (vem às vezes sem o 9).
      const tel = normTelImport(l.telefoneRaw) || normTelImport(l.whatsappRaw);
      if (!tel) {
        invalidos++;
        continue;
      }
      const nomeOk = nomeUtil(l.nome);
      const atual = porTel.get(tel);
      if (!atual) {
        porTel.set(tel, { nome: nomeOk, telefone: tel, pedidos: l.pedidos, diasInatividade: l.diasInatividade });
      } else {
        if (!atual.nome && nomeOk) atual.nome = nomeOk;
        atual.pedidos = Math.max(atual.pedidos ?? 0, l.pedidos ?? 0);
      }
    }
    const contatos = [...porTel.values()];
    semNome = contatos.filter((c) => !c.nome).length;
    const existentes = await this.telefonesExistentes(tenantId, contatos.map((c) => c.telefone));
    const marcados = contatos.map((c) => ({ ...c, novo: !existentes.has(c.telefone) }));
    const novos = marcados.filter((c) => c.novo).length;
    return {
      fonte,
      segmento,
      colunas: parsed.colunas,
      total: parsed.linhas.length,
      validos: contatos.length,
      invalidos,
      semNome,
      novos,
      jaExistem: contatos.length - novos,
      limite: IMPORT_MAX, // por gravação — a tela divide
      truncado: false,
      contatos: marcados,
    };
  }

  // Commit: grava os contatos revisados na base própria (dedup por telefone via onConflict).
  // Option A: entram elegíveis a marketing (opt_out=false), com consentimento DECLARADO.
  // `origem` (planilha): { fonte, segmento } → gravado em cliente.importacao junto com os
  // pedidos/dias de inatividade de cada contato. Cliente que JÁ existe não é tocado.
  async importarContatos(
    user: AuthUser,
    contatos: { nome?: string; telefone?: string; pedidos?: number | null; diasInatividade?: number | null }[],
    consentimento: boolean,
    origemImport?: { fonte?: string; segmento?: string } | null,
  ) {
    if (!consentimento)
      throw new BadRequestException('É preciso declarar que você tem autorização destes contatos.');
    if (!Array.isArray(contatos) || !contatos.length)
      throw new BadRequestException('Nenhum contato para importar.');
    if (contatos.length > IMPORT_MAX)
      throw new BadRequestException(
        `Máximo de ${IMPORT_MAX} contatos por importação. Divida o arquivo e importe em partes.`,
      );
    // Procedência da planilha (mig 271): só fontes/segmentos conhecidos.
    const segOk = SEGMENTOS_IMPORT.includes(origemImport?.segmento as SegmentoImport)
      ? (origemImport!.segmento as SegmentoImport)
      : null;
    const fonteOk = origemImport && FONTES_IMPORT.includes(String(origemImport.fonte)) ? String(origemImport.fonte) : null;
    const importadoEm = new Date().toISOString();
    const inteiro = (v: any) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Math.max(0, Math.trunc(Number(v))) : null);
    const recebidos = contatos.length;
    const porTel = new Map<string, { nome: string | null; pedidos: number | null; dias: number | null }>();
    let invalidos = 0;
    for (const c of contatos) {
      const tel = normTelImport(c.telefone);
      if (!tel) {
        invalidos++;
        continue;
      }
      const nome = String(c.nome ?? '').trim().slice(0, 120) || null;
      const atual = porTel.get(tel);
      if (!atual) porTel.set(tel, { nome, pedidos: inteiro(c.pedidos), dias: inteiro(c.diasInatividade) });
      else if (!atual.nome && nome) atual.nome = nome;
    }
    // Dedup contra a base em CÓDIGO (não há unique em (tenant, telefone) — ON CONFLICT nesse
    // alvo daria 42P10; e a base mistura com/sem DDI 55). Só entram os realmente novos.
    const existentes = await this.telefonesExistentes(user.tenantId, [...porTel.keys()]);
    const rows = [...porTel.entries()]
      .filter(([telefone]) => !existentes.has(telefone))
      .map(([telefone, c]) => ({
        tenantId: user.tenantId,
        telefone,
        nome: c.nome,
        importacao: fonteOk
          ? { fonte: fonteOk, segmento: segOk, pedidos: c.pedidos, diasInatividade: c.dias, importadoEm }
          : null,
        // Marca a proveniência (LGPD): distingue/permite expurgar contatos importados vs.
        // os que pediram pelo cardápio. origem_id fica nulo → uq_cliente_origem (parcial,
        // where origem is not null) não colide (nulos são distintos entre si no índice).
        origem: 'importado' as string | null,
        consentimentoLgpd: true,
      }));
    const duplicados = porTel.size - rows.length;
    let inseridos = 0;
    for (let i = 0; i < rows.length; i += 500) {
      const fatia = rows.slice(i, i + 500);
      if (!fatia.length) continue;
      const ret = await this.db.insert(cliente).values(fatia).returning({ id: cliente.id });
      inseridos += ret.length;
    }
    await this.auditoria.registrar({
      tenantId: user.tenantId,
      atorId: user.colaboradorId,
      atorPerfil: user.categoria,
      tipo: 'importacao',
      acao: 'clientes.importar',
      origem: 'web',
      detalhe: {
        recebidos, validos: porTel.size, inseridos, duplicados, invalidos, consentimento: true,
        ...(fonteOk ? { fonte: fonteOk, segmento: segOk } : {}),
      },
    });
    return { recebidos, inseridos, duplicados, invalidos };
  }

  // ===== CRM / segmentação (F3) — base do lojista, USO INTERNO, sempre por tenant =====
  // Contagem por segmento (recência/frequência) para os cartões/abas da tela.
  async crmResumo(tenantId: string) {
    const r: any = await this.db.execute(sql`
      with camp as (
        select cliente_id from pedido_externo
        where tenant_id = ${tenantId} and cliente_id is not null and status <> 'cancelado'
          and criado_em >= now() - interval '30 days'
        group by cliente_id having count(*) >= 3
      )
      select
        count(*)::int as total,
        count(*) filter (where c.ultimo_pedido_em >= ${inicioDoPeriodo('month')})::int as mes,
        count(*) filter (where c.ultimo_pedido_em >= now() - interval '30 days')::int as d30,
        count(*) filter (where c.ultimo_pedido_em < now() - interval '30 days')::int as sem30,
        count(*) filter (where c.ultimo_pedido_em < now() - interval '60 days')::int as sem60,
        (select count(*)::int from camp) as campeoes,
        count(*) filter (where c.importacao is not null)::int as importados,
        count(*) filter (where c.importacao->>'fonte' = 'anotaai' and c.importacao->>'segmento' = 'ativo')::int as anotaai_ativo,
        count(*) filter (where c.importacao->>'fonte' = 'anotaai' and c.importacao->>'segmento' = 'inativo')::int as anotaai_inativo,
        count(*) filter (where c.importacao->>'fonte' = 'anotaai' and c.importacao->>'segmento' = 'potencial')::int as anotaai_potencial
      from cliente c where c.tenant_id = ${tenantId}`);
    return (r.rows ?? r)[0] ?? { total: 0, mes: 0, d30: 0, sem30: 0, sem60: 0, campeoes: 0, importados: 0, anotaai_ativo: 0, anotaai_inativo: 0, anotaai_potencial: 0 };
  }

  // Lista de clientes por segmento + busca (nome/telefone). Escopo por tenant.
  // Fragmentos de filtro compartilhados (lista + exportação): segmento, busca,
  // canal e bairro. Retorna um único SQL para o WHERE.
  /** O segmento "pelo perfil" na lista (F7 parte 1): recusa fora das regras antes de qualquer consulta. */
  conferirSegmentoDoPerfil(user: { tenantId: string; categoria?: string | null }, segmento: unknown) {
    return conferirSegmentoDoPerfil(this.db, user, segmento);
  }

  private filtrosCrm(opts: {
    segmento?: string;
    busca?: string;
    canal?: string;
    bairro?: string;
    ids?: string[];
  }) {
    const seg: Record<string, any> = {
      mes: sql`and c.ultimo_pedido_em >= ${inicioDoPeriodo('month')}`,
      '30d': sql`and c.ultimo_pedido_em >= now() - interval '30 days'`,
      sem_30: sql`and c.ultimo_pedido_em < now() - interval '30 days'`,
      sem_60: sql`and c.ultimo_pedido_em < now() - interval '60 days'`,
      campeoes: sql`and (select count(*) from pedido_externo p where p.cliente_id = c.id and p.status <> 'cancelado' and p.criado_em >= now() - interval '30 days') >= 3`,
      // Base importada (mig 271) — ex.: clientes exportados da Anota Aí, por segmento de lá.
      importados: sql`and c.importacao is not null`,
      anotaai_ativo: sql`and c.importacao->>'fonte' = 'anotaai' and c.importacao->>'segmento' = 'ativo'`,
      anotaai_inativo: sql`and c.importacao->>'fonte' = 'anotaai' and c.importacao->>'segmento' = 'inativo'`,
      anotaai_potencial: sql`and c.importacao->>'fonte' = 'anotaai' and c.importacao->>'segmento' = 'potencial'`,
    };
    // Os segmentos "pelo perfil" (F7 parte 1; a rota já conferiu papel, módulo e nuvem — `conferirSegmentoDoPerfil`).
    const segFrag = seg[String(opts.segmento ?? '')] ?? sqlSegmentoDoPerfil(opts.segmento) ?? sql``;
    const busca = (opts.busca ?? '').trim();
    const buscaFrag = busca
      ? sql`and (c.nome ilike ${'%' + busca + '%'} or c.telefone ilike ${'%' + busca.replace(/\D/g, '') + '%'})`
      : sql``;
    const canal = (opts.canal ?? '').trim();
    const canalFrag = canal
      ? sql`and exists (select 1 from pedido_externo p where p.cliente_id = c.id and p.canal = ${canal})`
      : sql``;
    const bairro = (opts.bairro ?? '').trim();
    const bairroFrag = bairro
      ? sql`and exists (select 1 from pedido_externo p where p.cliente_id = c.id and lower(p.endereco_bairro) = lower(${bairro}))`
      : sql``;
    // Seleção explícita (checkbox na tela) — restringe a estes ids. Usa lista de binds
    // (sql.join) em vez de `any(${ids}::uuid[])` — o template sql do Drizzle serializava o
    // array errado (o ::uuid[] recebia o UUID cru, sem chaves) → "malformed array literal".
    const idsFrag =
      opts.ids && opts.ids.length
        ? sql`and c.id in (${sql.join(
            opts.ids.map((id) => sql`${id}::uuid`),
            sql`, `,
          )})`
        : sql``;
    return sql`${segFrag} ${buscaFrag} ${canalFrag} ${bairroFrag} ${idsFrag}`;
  }

  async crmClientes(
    tenantId: string,
    opts: {
      segmento?: string;
      busca?: string;
      canal?: string;
      bairro?: string;
      ids?: string[];
      ordenar?: string;
      direcao?: string;
      limite?: number;
      offset?: number;
    },
  ) {
    const limite = Math.min(Math.max(Number(opts.limite) || 50, 1), 5000);
    const offset = Math.max(Number(opts.offset) || 0, 0);
    const filtros = this.filtrosCrm(opts);
    // Ordenação por coluna (whitelist — nunca interpola input cru).
    const cols: Record<string, any> = {
      nome: sql`c.nome`,
      pedidos: sql`c.total_pedidos`,
      ultimo: sql`c.ultimo_pedido_em`,
      total: sql`c.total_gasto`,
      ticket: sql`(c.total_gasto / nullif(c.total_pedidos, 0))`,
    };
    const col = cols[String(opts.ordenar ?? '')] ?? sql`c.ultimo_pedido_em`;
    const dir = String(opts.direcao ?? '').toLowerCase() === 'asc' ? sql`asc` : sql`desc`;
    const r: any = await this.db.execute(sql`
      select c.id, c.nome, c.telefone, c.total_pedidos, c.total_gasto,
             c.ultimo_pedido_em, c.primeiro_pedido_em, c.opt_out_marketing,
             coalesce((select count(*) from pedido_externo p where p.cliente_id = c.id and p.status <> 'cancelado' and p.criado_em >= now() - interval '30 days'), 0)::int as pedidos_30d,
             coalesce((select array_agg(distinct p.canal) from pedido_externo p where p.cliente_id = c.id), '{}') as canais
      from cliente c
      where c.tenant_id = ${tenantId} ${filtros}
      order by ${col} ${dir} nulls last
      limit ${limite} offset ${offset}`);
    return r.rows ?? r;
  }

  // Bairros distintos (para o filtro do CRM), a partir dos pedidos do tenant.
  // Só NOMES de bairro — exclui faixas de distância (raio: "3 km", "0 a 2 km"…).
  async crmBairros(tenantId: string) {
    const r: any = await this.db.execute(sql`
      select distinct endereco_bairro as bairro from pedido_externo
      where tenant_id = ${tenantId}
        and coalesce(endereco_bairro, '') <> ''
        and endereco_bairro ~ '[A-Za-zÀ-ÿ]'   -- tem letra (é nome, não número)
        and endereco_bairro !~ '^[0-9]'        -- não começa com dígito (distância)
        and endereco_bairro !~* 'km|raio|metro'-- não é faixa de distância
      order by 1 limit 300`);
    return (r.rows ?? r).map((x: any) => x.bairro);
  }

  private brl(n: number) {
    return (Number(n) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }

  private linhasExport(rows: any[]) {
    return rows.map((c: any) => ({
      nome: c.nome || 'Cliente',
      telefone: c.telefone || '',
      pedidos: Number(c.total_pedidos) || 0,
      ultimo: c.ultimo_pedido_em ? new Date(c.ultimo_pedido_em).toLocaleDateString('pt-BR', { timeZone: FUSO_OPERACAO }) : '',
      ticket: Number(c.total_pedidos) > 0 ? Number(c.total_gasto) / Number(c.total_pedidos) : 0,
      total: Number(c.total_gasto) || 0,
      canais: Array.isArray(c.canais) ? c.canais.join(', ') : '',
    }));
  }

  private readonly EXPORT_HEAD = ['Nome', 'Telefone', 'Pedidos', 'Último pedido', 'Ticket médio', 'Total gasto', 'Canais'];

  // O NOME É O CLIENTE QUEM ESCREVE (no cardápio): "=1+1" virava FÓRMULA quando a loja abria a planilha (segunda rodada
  // da avaliação de segurança, B-03). As duas saídas passam pelo escritor comum (`common/escrever-planilha`): o CSV põe
  // um apóstrofo no texto que começa com = + - @, e o Excel sai como .xlsx de verdade, com o texto DENTRO da célula
  // (nunca avaliado) — antes era uma página HTML com extensão .xls, que o Excel e o LibreOffice avaliam.
  private gerarCsv(linhas: any[]): Buffer {
    return escreverCsv([
      this.EXPORT_HEAD,
      ...linhas.map((l) => [l.nome, l.telefone, l.pedidos, l.ultimo, this.brl(l.ticket), this.brl(l.total), l.canais]),
    ]);
  }

  private gerarXlsx(linhas: any[]): Buffer {
    const centavos = (n: number) => Math.round((Number(n) || 0) * 100) / 100;
    return escreverXlsx(
      [
        this.EXPORT_HEAD,
        ...linhas.map((l) => [l.nome, l.telefone, l.pedidos, l.ultimo, centavos(l.ticket), centavos(l.total), l.canais]),
      ],
      { planilha: 'Clientes', larguras: [32, 16, 9, 14, 13, 13, 24] },
    );
  }

  private gerarPdf(linhas: any[]): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 36 });
      const chunks: Buffer[] = [];
      doc.on('data', (c: Buffer) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
      doc.fontSize(14).text('Base de clientes');
      doc
        .fontSize(8)
        .fillColor('#666')
        .text(
          `Exportado em ${dataHoraNoFuso()} · ${linhas.length} cliente(s) · uso interno (LGPD)`,
        );
      doc.moveDown(0.4).fillColor('#000').fontSize(8);
      linhas.forEach((l) => {
        doc.text(
          `${l.nome}  ·  ${l.telefone || '—'}  ·  ${l.pedidos} ped.  ·  ${l.ultimo || '—'}  ·  ticket ${this.brl(l.ticket)}  ·  total ${this.brl(l.total)}  ·  ${l.canais || '—'}`,
        );
      });
      doc.end();
    });
  }

  // Exporta a base filtrada/selecionada (CSV/Excel/PDF). AUDITA sempre (dado
  // sensível/LGPD). RBAC no controller (presidente/gerente + clientes_exportar).
  async exportar(
    user: AuthUser,
    opts: {
      formato?: string;
      segmento?: string;
      busca?: string;
      canal?: string;
      bairro?: string;
      ids?: string[];
      ordenar?: string;
      direcao?: string;
    },
  ) {
    const formato = ['csv', 'excel', 'pdf'].includes(String(opts.formato)) ? String(opts.formato) : 'csv';
    // O segmento "pelo perfil" exportado segue as regras da lista (F7 parte 1) — a exportação não vira porta do perfil.
    await this.conferirSegmentoDoPerfil(user, opts.segmento);
    const rows = await this.crmClientes(user.tenantId, { ...opts, limite: 5000, offset: 0 });
    await this.auditoria.registrar({
      tenantId: user.tenantId,
      atorId: user.colaboradorId,
      atorPerfil: user.categoria,
      tipo: 'exportacao',
      acao: 'clientes.exportar',
      detalhe: {
        formato,
        total: rows.length,
        filtros: {
          segmento: opts.segmento || null,
          // o que foi buscado pode ser o nome ou o telefone de alguém: na trilha vai só que houve busca
          comBusca: !!String(opts.busca ?? '').trim(),
          canal: opts.canal || null,
          bairro: opts.bairro || null,
          selecionados: opts.ids?.length ?? null,
        },
      },
      origem: 'web',
    });
    const linhas = this.linhasExport(rows);
    const stamp = hojeISO();
    if (formato === 'csv')
      return {
        filename: `clientes-${stamp}.csv`,
        mime: 'text/csv;charset=utf-8',
        base64: this.gerarCsv(linhas).toString('base64'),
      };
    if (formato === 'excel')
      return {
        filename: `clientes-${stamp}.xlsx`,
        mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        base64: this.gerarXlsx(linhas).toString('base64'),
      };
    const buf = await this.gerarPdf(linhas);
    return { filename: `clientes-${stamp}.pdf`, mime: 'application/pdf', base64: buf.toString('base64') };
  }

  // Histórico de pedidos de um cliente (drill-down). Escopo por tenant.
  async crmHistorico(tenantId: string, clienteId: string) {
    const r: any = await this.db.execute(sql`
      select id, numero, display_id, canal, tipo, status, total, criado_em
      from pedido_externo
      where tenant_id = ${tenantId} and cliente_id = ${clienteId}
      order by criado_em desc limit 100`);
    return r.rows ?? r;
  }

  // Funil de conversão do cardápio (F4) — sessões distintas por etapa, no período.
  async crmFunil(tenantId: string, dias: number) {
    const d = Math.min(Math.max(Number(dias) || 30, 1), 365);
    const vazio = { visitas: 0, carrinho: 0, checkout: 0, pedidos: 0 };
    // cardapio_evento é @cloud-only (mig 196) — não existe no edge, que roda o mesmo
    // backend. Abrir o funil no app local dava 500 (relation does not exist). Best-effort:
    // sem a tabela, o funil mostra estado vazio (o dado do funil é só da nuvem).
    try {
      const r: any = await this.db.execute(sql`
        select
          count(distinct sessao) filter (where tipo = 'view_menu')::int as visitas,
          count(distinct sessao) filter (where tipo = 'add_carrinho')::int as carrinho,
          count(distinct sessao) filter (where tipo = 'checkout')::int as checkout,
          count(distinct sessao) filter (where tipo = 'pedido')::int as pedidos
        from cardapio_evento
        where tenant_id = ${tenantId} and criado_em >= now() - (${d} || ' days')::interval`);
      return (r.rows ?? r)[0] ?? vazio;
    } catch {
      return vazio;
    }
  }

  async identificar(cardapioToken: string, dto: { telefone?: string; nome?: string }) {
    const tenantId = await this.tenantDoCardapio(cardapioToken);
    const c = await this.acharOuCriarCliente(tenantId, dto.telefone, dto.nome);
    // CL-4 (auditoria ago/2026): o token do cardápio fica na URL PÚBLICA, então
    // identificar só pelo telefone NÃO prova posse. Não emitimos mais sessão
    // (clienteToken) nem devolvemos endereços/PII aqui — senão qualquer um que
    // saiba o telefone da vítima lê o endereço de casa + histórico. Para receber
    // sessão + endereços é preciso confirmar o OTP (enviarOtp/confirmarOtp).
    // Aqui devolvemos só o mínimo para saudação/pré-preenchimento do nome.
    return {
      cliente: { id: c.id, nome: c.nome },
      requerOtp: true,
    };
  }

  // Link curto por cliente (slug ~8 chars). Reusa o slug se já existir.
  //
  // SÓ O ROBÔ (n8n, com a senha do robô) pede o link — ele manda ao PRÓPRIO número do cliente, no
  // WhatsApp. O slug vale uma sessão (resolverLink → clienteToken → endereços, histórico, código de
  // entrega); devolvê-lo a quem só sabe o token PÚBLICO do cardápio e um telefone anulava o CL-4
  // (ERR-316).
  async criarLink(
    cardapioToken: string,
    dto: { telefone?: string; nome?: string },
    segredo: string,
  ): Promise<{ slug: string; url: string }> {
    if (!segredoDoRoboOk(segredo)) throw new UnauthorizedException('Não autorizado.');
    // O Direct do Instagram (mig 378) não tem telefone: `ig:<igsid>` sem o `ig:` viraria um cadastro com os dígitos do
    // Instagram (V79). No Direct o robô manda o link do cardápio.
    if (ehChaveDoDirect(dto?.telefone)) throw new BadRequestException('No Direct do Instagram não há link do cliente: mande o link do cardápio.');
    // O Messenger do Facebook (mig 386) também não tem telefone: `fb:<psid>` sem o `fb:` viraria um cadastro com os dígitos
    // do Messenger (V79). No Messenger o robô manda o link do cardápio.
    if (ehChaveDoMessenger(dto?.telefone)) throw new BadRequestException('No Messenger do Facebook não há link do cliente: mande o link do cardápio.');
    // O chat do iFood e da 99 (F5, mig 383) não tem telefone nem link: o cliente já fez o pedido pela plataforma, e link no
    // chat a plataforma proíbe. `chat:<id>` sem o prefixo viraria um cadastro com os dígitos do id.
    if (ehChaveDoChat(dto?.telefone))
      throw new BadRequestException('No chat do iFood e da 99 não há link do cliente: o cliente já tem o pedido, e a plataforma proíbe link no chat.');
    // Os comentários dos posts do Instagram (F6, mig 384) não têm telefone nem link (o comentário é público e o Instagram não
    // deixa clicar): `cm:<id>` sem o prefixo viraria um cadastro com os dígitos do id do comentário.
    if (ehChaveDoComentario(dto?.telefone))
      throw new BadRequestException('No comentário do Instagram não há link do cliente: o comentário é público — para pedir, chame no Direct.');
    // A conversa de TESTE do atendente (mig 382) não tem cliente: `teste:<id>` sem o prefixo viraria um cadastro com os
    // dígitos do id. Recusa como o Direct — e a conversa de teste ganha a linha 'sistema' (quando é desta empresa).
    if (ehChaveDeTeste(dto?.telefone)) {
      await this.linkNoTeste(cardapioToken, dto?.telefone);
      throw new BadRequestException('No teste do atendente não há link do cliente: mande o link do cardápio.');
    }
    const tenantId = await this.tenantDoCardapio(cardapioToken);
    const c = await this.acharOuCriarCliente(tenantId, dto.telefone, dto.nome);
    let [link] = await this.db
      .select()
      .from(clienteLink)
      .where(eq(clienteLink.clienteId, c.id));
    if (!link) {
      // slug base62 curto, com retry em caso de colisão (unique).
      for (let i = 0; i < 5 && !link; i++) {
        const slug = randomBytes(6).toString('base64url').slice(0, 8);
        try {
          [link] = await this.db
            .insert(clienteLink)
            .values({ tenantId, clienteId: c.id, slug })
            .returning();
        } catch {
          /* colisão de slug: tenta de novo */
        }
      }
    }
    const base = process.env.APP_URL ?? 'https://app.dmsregem.com';
    // CL-4: NÃO devolvemos sessão aqui. O link (slug) é a credencial de posse — a
    // sessão é emitida só quando o próprio cliente ABRE o link (resolverLink).
    return {
      slug: link.slug,
      url: `${base}/c/${cardapioToken}?u=${link.slug}`,
    };
  }

  // Resolve um slug curto → clienteToken assinado (para o cardápio identificar).
  async resolverLink(cardapioToken: string, slug: string) {
    const tenantId = await this.tenantDoCardapio(cardapioToken);
    const [link] = await this.db
      .select()
      .from(clienteLink)
      .where(and(eq(clienteLink.tenantId, tenantId), eq(clienteLink.slug, slug)));
    if (!link) throw new NotFoundException('Link inválido.');
    return { clienteToken: assinarCliente(link.clienteId, tenantId) };
  }

  // ── OTP (confirmação do telefone por WhatsApp) ──────────────────────────────
  // Gera um código de 6 dígitos, guarda (expira em OTP_MIN) e dispara o webhook
  // do n8n (integração da loja ou OTP_WEBHOOK_URL) que envia pelo Evolution.
  async enviarOtp(cardapioToken: string, telefone?: string) {
    const tenantId = await this.tenantDoCardapio(cardapioToken);
    // Como o cadastro guarda (sem o 55): o mesmo número no envio, na confirmação e na busca do
    // cadastro — com o 55 digitado, o login criava um SEGUNDO cliente (ERR-135).
    const tel = telefoneCadastro(telefone);
    if (tel.length < 10) throw new BadRequestException('Telefone inválido.');

    // Código seguro (uniforme, imprevisível): randomInt em vez de Math.random.
    const codigo = String(randomInt(100000, 1000000)); // 6 dígitos [100000..999999]
    const expira = new Date(Date.now() + OTP_MIN * 60000);
    // UM CÓDIGO NOVO POR TELEFONE A CADA MINUTO, e poucos por quarto de hora (segunda rodada da avaliação de segurança,
    // B-02). Cada código novo zera as tentativas e manda uma mensagem: sem intervalo por telefone, dois pedidos seguidos
    // devolviam as cinco tentativas a quem estava adivinhando. A decisão é tomada com o telefone travado (a tabela não tem
    // índice único: dois pedidos em paralelo gravavam dois códigos). Dentro do minuto, o pedido repetido não troca nada:
    // o código que já foi segue valendo, com as tentativas que ele tem.
    const decisao = await this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('cliente-otp'), hashtext(${`${tenantId}:${tel}`}))`);
      const doTelefone = and(eq(clienteOtp.tenantId, tenantId), eq(clienteOtp.telefone, tel));
      const [recente] = await tx
        .select({ expiraEm: clienteOtp.expiraEm })
        .from(clienteOtp)
        .where(and(doTelefone, sql`${clienteOtp.criadoEm} > now() - interval '${sql.raw(String(OTP_INTERVALO_SEG))} seconds'`))
        .orderBy(desc(clienteOtp.criadoEm))
        .limit(1);
      if (recente) return { recente: recente.expiraEm };
      if (!this.codigosPorTelefone.contar(`${tenantId}:${tel}`)) return { teto: true as const };
      await tx.delete(clienteOtp).where(doTelefone);
      // Guarda só o HASH — o texto puro nunca vai ao banco.
      await tx.insert(clienteOtp).values({ tenantId, telefone: tel, codigoHash: hashOtp(codigo), expiraEm: expira });
      return { novo: true as const };
    });
    if ('teto' in decisao)
      throw new HttpException('Muitos códigos pedidos para este número. Tente de novo em alguns minutos.', HttpStatus.TOO_MANY_REQUESTS);
    if ('recente' in decisao) return { ok: true, expiraEm: decisao.recente, enviado: true };

    // Loja (para o texto da mensagem) + disparo do webhook (best-effort).
    const [cfg] = await this.db
      .select({ nome: cardapioConfig.nomePublico })
      .from(cardapioConfig)
      .where(eq(cardapioConfig.token, cardapioToken));
    const wh = await this.resolverWebhook(tenantId);
    let enviado = false;
    if (wh) {
      // Sempre com o 55 do país (`tel` já vem sem ele). Antes, "começa com 55?" confundia o DDD
      // 55 (RS) com o código do país e o código ia para um número errado.
      const whats = tel.length <= 11 ? `55${tel}` : tel;
      enviado = await this.dispararWebhook(
        wh.url,
        {
          evento: 'otp', // n8n roteia: 'otp' → texto do código; 'status' → aviso de pedido
          telefone: tel,
          telefoneWhatsapp: whats, // com DDI 55, formato que o Evolution espera
          codigo,
          loja: cfg?.nome ?? 'Regem',
          tenantId,
        },
        wh.secret,
      );
    } else {
      this.logger.warn(
        'Nenhum webhook n8n configurado (integração da loja nem OTP_WEBHOOK_URL) — código gerado mas não enviado.',
      );
    }
    return { ok: true, expiraEm: expira, enviado };
  }

  // Confirma o código e devolve a identidade (nome é obrigatório no cadastro).
  async confirmarOtp(
    cardapioToken: string,
    dto: { telefone?: string; codigo?: string; nome?: string },
  ) {
    const tenantId = await this.tenantDoCardapio(cardapioToken);
    const tel = telefoneCadastro(dto.telefone); // o mesmo do envio (ERR-135)
    const doTelefone = and(eq(clienteOtp.tenantId, tenantId), eq(clienteOtp.telefone, tel));
    // A tentativa é RESERVADA antes de comparar, na mesma instrução que confere a validade e o teto (B-02). Ler,
    // comparar e só então gravar "tentativas + 1" deixava dez pedidos em paralelo lerem o mesmo zero: dez palpites num
    // código de cinco, e o contador terminava em 1.
    const reservadas = await this.db
      .update(clienteOtp)
      .set({ tentativas: sql`${clienteOtp.tentativas} + 1` })
      .where(and(doTelefone, sql`${clienteOtp.expiraEm} > now()`, sql`${clienteOtp.tentativas} < ${OTP_MAX_TENTATIVAS}`))
      .returning({ id: clienteOtp.id, codigoHash: clienteOtp.codigoHash });
    if (!reservadas.length) {
      // só para a frase: o código venceu (ou não existe) × as tentativas acabaram
      const [linha] = await this.db
        .select({ tentativas: clienteOtp.tentativas, expiraEm: clienteOtp.expiraEm })
        .from(clienteOtp)
        .where(doTelefone)
        .orderBy(desc(clienteOtp.criadoEm))
        .limit(1);
      if (linha && linha.expiraEm >= new Date() && linha.tentativas >= OTP_MAX_TENTATIVAS)
        throw new BadRequestException('Muitas tentativas. Peça um novo código.');
      throw new BadRequestException('Código expirado. Peça um novo.');
    }
    // Compara HASH com HASH (o banco não tem o código em claro).
    const informado = hashOtp(String(dto.codigo ?? ''));
    const otp = reservadas.find((o) => !!o.codigoHash && o.codigoHash === informado);
    if (!otp) throw new BadRequestException('Código incorreto.');

    // Código ok: acha/cria o cliente. Nome é obrigatório ao criar.
    const existente = await this.cadastroPorTelefone(tenantId, tel);
    const nome = dto.nome?.trim();
    if (!existente && !nome) throw new BadRequestException('Informe seu nome.');
    // O código é GASTO na mesma transação que cria ou renomeia o cliente: de duas confirmações certas ao mesmo tempo, a
    // segunda espera a primeira, não acha mais o código e sai — sem isso, cada uma criava um cliente (a tabela não tem
    // índice único por telefone). O que falhar no meio devolve o código.
    const c = await this.db.transaction(async (tx) => {
      const gasto = await tx.delete(clienteOtp).where(eq(clienteOtp.id, otp.id)).returning({ id: clienteOtp.id });
      if (!gasto.length) throw new BadRequestException('Código expirado. Peça um novo.');
      if (!existente) {
        const [novo] = await tx
          .insert(cliente)
          .values({ tenantId, telefone: tel, nome: nome as string, consentimentoLgpd: true })
          .returning();
        return novo;
      }
      if (nome && nome !== existente.nome) {
        const [renomeado] = await tx
          .update(cliente)
          .set({ nome, atualizadoEm: new Date() })
          .where(eq(cliente.id, existente.id))
          .returning();
        return renomeado;
      }
      return existente;
    });

    return {
      clienteToken: assinarCliente(c.id, tenantId),
      cliente: { id: c.id, nome: c.nome, telefone: c.telefone },
      enderecos: await this.enderecosDe(c.id),
    };
  }

  // Perfil completo: dados + endereços + histórico (para "pedir de novo").
  // O histórico traz total, desconto, taxa, endereço e forma de pagamento (detalhe
  // do pedido) e uma flag `resgate` (pedido que usou prêmio de fidelidade).
  async perfil(cardapioToken: string, clienteToken?: string) {
    const c = await this.clienteDoToken(cardapioToken, clienteToken);
    const historico = await this.db
      .select({
        id: pedidoExterno.id,
        numero: pedidoExterno.numero,
        total: pedidoExterno.total,
        desconto: pedidoExterno.desconto,
        descontos: pedidoExterno.descontos,
        taxaEntrega: pedidoExterno.taxaEntrega,
        cupom: pedidoExterno.cupom,
        trocoPara: pedidoExterno.trocoPara,
        status: pedidoExterno.status,
        statusPagamento: pedidoExterno.statusPagamento,
        pago: pedidoExterno.pago,
        tipo: pedidoExterno.tipo,
        canal: pedidoExterno.canal,
        codigoEntrega: pedidoExterno.codigoEntrega,
        itens: pedidoExterno.itens,
        formaPagamento: pedidoExterno.formaPagamento,
        bandeira: pedidoExterno.bandeira,
        endereco: pedidoExterno.endereco,
        enderecoRua: pedidoExterno.enderecoRua,
        enderecoNumero: pedidoExterno.enderecoNumero,
        enderecoBairro: pedidoExterno.enderecoBairro,
        criadoEm: pedidoExterno.criadoEm,
        confirmadoEm: pedidoExterno.confirmadoEm,
        despachadoEm: pedidoExterno.despachadoEm,
        concluidoEm: pedidoExterno.concluidoEm,
        canceladoEm: pedidoExterno.canceladoEm,
      })
      .from(pedidoExterno)
      .where(eq(pedidoExterno.clienteId, c.id))
      .orderBy(desc(pedidoExterno.criadoEm))
      .limit(10);

    // Marca quais pedidos foram resgate de fidelidade (prêmio "usado" no pedido).
    const ids = historico.map((p) => p.id);
    let resgates = new Set<string>();
    if (ids.length) {
      const rows = await this.db
        .select({ pedidoId: fidelidadeResgate.pedidoId })
        .from(fidelidadeResgate)
        .where(
          and(
            eq(fidelidadeResgate.tenantId, c.tenantId),
            eq(fidelidadeResgate.status, 'usado'),
            inArray(fidelidadeResgate.pedidoId, ids),
          ),
        );
      resgates = new Set(rows.map((r) => r.pedidoId).filter(Boolean) as string[]);
    }

    // Endereços, promoções e o aniversário juntos (o banco fica longe: cada ida custa). Os dois últimos nunca rejeitam.
    const [enderecos, promocoes, aniversario] = await Promise.all([
      this.enderecosDe(c.id),
      this.promocoesDe(cardapioToken, c),
      this.aniversario.paraOCliente(c.tenantId, c.id).catch((e: any) => {
        this.logger.warn(`aniversário do perfil ${c.id} não lido: ${e?.message ?? e}`);
        return null;
      }),
    ]);
    return {
      cliente: { id: c.id, nome: c.nome, telefone: c.telefone },
      enderecos,
      // O aniversário (Onda 3, mig 357): a data, desde quando vale, se ainda pode corrigir e se a confirmação pergunta.
      aniversario,
      // A chave "Promoções pelo WhatsApp" (`null` = a loja não manda promoção: o bloco não aparece).
      // Nunca derruba o Perfil: sem a tabela do histórico, o motivo vai para o log.
      promocoes,
      historico: historico.map((p) => {
        // Expõe o código só p/ entrega própria não-marketplace; não vaza o canal cru nem o detalhe interno do desconto (quem bancou).
        const { canal, codigoEntrega, descontos, ...rest } = p;
        const codigo =
          p.tipo !== 'retirada' &&
          !['ifood', '99food'].includes(String(canal)) &&
          codigoEntrega
            ? String(codigoEntrega)
            : null;
        return {
          ...rest,
          codigoEntrega: codigo,
          resgate: resgates.has(p.id),
          // O desconto com o nome de cada parte, e o pedido que saiu de graça ("Nada a pagar" no lugar da forma).
          descontoLinhas: linhasDeDesconto({ canal, desconto: p.desconto, descontos }),
          semCusto: pedidoSemCusto(p),
        };
      }),
    };
  }

  /** O nome público da loja do cardápio (o que entra na frase das promoções). */
  private async nomeDaLoja(cardapioToken: string): Promise<string | null> {
    const [cfg] = await this.db
      .select({ nome: cardapioConfig.nomePublico })
      .from(cardapioConfig)
      .where(eq(cardapioConfig.token, cardapioToken));
    return cfg?.nome ?? null;
  }

  private async promocoesDe(cardapioToken: string, c: { tenantId: string; id: string; telefone: string | null }) {
    try {
      return await promocoesDoPerfil(this.db, c, await this.nomeDaLoja(cardapioToken));
    } catch (e: any) {
      new Logger('ClientePromocoes').warn(
        `promoções do cliente ${c.id.slice(0, 8)} não lidas: ${e?.code ? `[${e.code}] ` : ''}${e?.message ?? e}`,
      );
      return null;
    }
  }

  /**
   * A chave "Promoções pelo WhatsApp" do Perfil (mockup aprovado em 01/10/2026). Quem chega aqui
   * entrou com o código do WhatsApp ou pelo link enviado ao próprio número: é o dono dele.
   * Desligar = sair (vale na hora, em todas as campanhas da loja); ligar = volta a receber.
   */
  // ===== Aniversário (Onda 3, mig 357) — só do próprio cliente (token de Sua conta) =====

  /** O cliente informa o dia e o mês (Perfil ou a pergunta da confirmação); corrige uma vez. */
  async informarAniversario(cardapioToken: string, clienteToken: string | undefined, dto: unknown) {
    const c = await this.clienteDoToken(cardapioToken, clienteToken);
    return { aniversario: await this.aniversario.peloCliente(c.tenantId, c.id, dto) };
  }

  /** "Agora não" na pergunta da confirmação: não pergunta de novo. */
  async aniversarioAgoraNao(cardapioToken: string, clienteToken: string | undefined) {
    const c = await this.clienteDoToken(cardapioToken, clienteToken);
    return { aniversario: await this.aniversario.agoraNao(c.tenantId, c.id) };
  }

  /** Os presentes (cupons pessoais) do cliente e os prêmios do Clube ainda fechados (mig 474) — Sua conta › Benefícios. */
  async presentes(cardapioToken: string, clienteToken: string | undefined) {
    const c = await this.clienteDoToken(cardapioToken, clienteToken);
    return {
      presentes: await this.aniversario.presentesDoCliente(c.tenantId, c.id),
      paraRevelar: await this.aniversario.premiosParaRevelar(c.tenantId, c.id),
      // O álbum de selos (A2): sem o Clube ou com erro, desligado (a conta abre do mesmo jeito).
      album: this.album ? await this.album.doCliente(c.tenantId, c.id).catch(() => ({ ativo: false as const })) : { ativo: false as const },
      // A meta do mês (A3): idem.
      meta: this.meta ? await this.meta.doCliente(c.tenantId, c.id).catch(() => ({ ativo: false as const })) : { ativo: false as const },
    };
  }

  /** O cliente escolhe o prêmio de um nível da meta do mês que bateu (A3) — só ele, pelo token de Sua conta. */
  async escolherDaMeta(cardapioToken: string, clienteToken: string | undefined, entrada: { mes?: unknown; nivel?: unknown; premioId?: unknown }) {
    const c = await this.clienteDoToken(cardapioToken, clienteToken);
    if (!this.meta) throw new BadRequestException('A meta do mês não está disponível agora.');
    return this.meta.escolher(c.tenantId, c.id, entrada);
  }

  /** O cliente escolhe o prêmio do álbum completo (A2) — só ele, pelo token de Sua conta. */
  async escolherDoAlbum(cardapioToken: string, clienteToken: string | undefined, premioId: unknown) {
    const c = await this.clienteDoToken(cardapioToken, clienteToken);
    if (!this.album) throw new BadRequestException('O álbum de selos não está disponível agora.');
    return this.album.escolher(c.tenantId, c.id, premioId);
  }

  /** Delivery › Clientes: o aniversário na gaveta do cliente. */
  aniversarioParaALoja(tenantId: string, clienteId: string) {
    return this.aniversario.paraALoja(tenantId, clienteId);
  }

  /** Delivery › Clientes: a loja anota ou corrige (com o motivo); gerente e presidente — o controller confere. */
  corrigirAniversario(user: AuthUser, clienteId: string, dto: unknown) {
    return this.aniversario.pelaLoja(user, clienteId, dto);
  }

  async definirPromocoes(cardapioToken: string, clienteToken: string | undefined, ativo: unknown) {
    const liga = exigirBooleano(ativo, 'ativo');
    const c = await this.clienteDoToken(cardapioToken, clienteToken);
    const lojaNome = await this.nomeDaLoja(cardapioToken);
    await definirNoPerfil(this.db, { tenantId: c.tenantId, clienteId: c.id, telefone: c.telefone, lojaNome, ativo: liga });
    return { promocoes: await promocoesDoPerfil(this.db, c, lojaNome) };
  }

  // PRIVACIDADE E O QUE O CLIENTE CONTA (F1c do docs/plano-perfil-cliente.md, §3.6, D11, D14, D15): as escolhas do cliente
  // sobre os próprios dados — sempre um "sim" clicado, com o texto mostrado no histórico — e o que ele conta (time, apelido,
  // "gostaria de encontrar", a alergia só com o "guardar"). Só com a prova de posse do `clienteToken` (V79).
  async privacidade(cardapioToken: string, clienteToken: string | undefined) {
    const c = await this.clienteDoToken(cardapioToken, clienteToken);
    return lerPrivacidade(this.db, c.tenantId, c.id);
  }

  async definirPrivacidade(cardapioToken: string, clienteToken: string | undefined, dto: any) {
    const p = lerPedidoDePrivacidade(dto);
    const c = await this.clienteDoToken(cardapioToken, clienteToken);
    await this.db.transaction((tx: any) => gravarPrivacidade(tx, c, p));
    return lerPrivacidade(this.db, c.tenantId, c.id);
  }

  // Backfill progressivo: geocodifica endereços salvos SEM coords (o form antigo não mandava e o
  // save não geocodificava — quebrava frete por raio E destino do rastreio). Lote pequeno
  // respeitando o Nominatim (~1/s). Só na NUVEM (não no edge, p/ não duplicar a escrita que
  // sincroniza). @Cron a cada 10 min; para sozinho quando não há mais o que preencher.
  @Cron('*/10 * * * *')
  async backfillGeocodeEnderecos() {
    if (ehServidorLocal()) return;
    try {
      const r: any = await this.db.execute(sql`
        select id, cliente_id, logradouro, numero, bairro, cidade
        from cliente_endereco
        where (lat is null or lng is null) and coalesce(logradouro, '') <> ''
        order by criado_em desc limit 20`);
      const rows = r.rows ?? r;
      let ok = 0;
      for (const e of rows) {
        let cidade = e.cidade || null;
        if (!cidade) {
          const cc: any = await this.db.execute(sql`
            select cidade from cliente_endereco
            where cliente_id = ${e.cliente_id} and cidade is not null and cidade <> '' limit 1`);
          cidade = (cc.rows ?? cc)[0]?.cidade ?? null;
        }
        const q = montarEndereco([e.logradouro, e.numero, e.bairro, cidade, 'Brasil']);
        const g = q ? await geocode(q).catch(() => null) : null;
        if (g) {
          await this.db
            .execute(sql`update cliente_endereco set lat = ${String(g.lat)}, lng = ${String(g.lng)} where id = ${e.id}`)
            .catch(() => {});
          ok++;
        }
        await new Promise((res) => setTimeout(res, 1100)); // ~1 req/s (política do Nominatim)
      }
      if (ok) new Logger('GeoBackfill').log(`${ok}/${rows.length} endereços geocodificados`);
    } catch {
      /* best-effort */
    }
  }

  async adicionarEndereco(cardapioToken: string, clienteToken: string | undefined, dto: any) {
    const c = await this.clienteDoToken(cardapioToken, clienteToken);
    const primeiro = (await this.enderecosDe(c.id)).length === 0;
    // Geocode no SERVIDOR quando o front não manda coords (o formulário nem sempre resolve): sem
    // lat/lng o endereço quebra o frete por raio E o destino do rastreio do entregador. Enriquece
    // com a cidade do cliente quando o endereço não traz cidade.
    let lat = dto.lat != null && dto.lat !== '' ? String(dto.lat) : null;
    let lng = dto.lng != null && dto.lng !== '' ? String(dto.lng) : null;
    if (!lat || !lng) {
      let cidade = dto.cidade || null;
      if (!cidade) {
        const cc: any = await this.db.execute(sql`
          select cidade from cliente_endereco
          where cliente_id = ${c.id} and cidade is not null and cidade <> '' limit 1`);
        cidade = (cc.rows ?? cc)[0]?.cidade ?? null;
      }
      const q = montarEndereco([dto.logradouro, dto.numero, dto.bairro, cidade, 'Brasil']);
      const g = q ? await geocode(q).catch(() => null) : null;
      if (g) {
        lat = String(g.lat);
        lng = String(g.lng);
      }
    }
    const [e] = await this.db
      .insert(clienteEndereco)
      .values({
        tenantId: c.tenantId,
        clienteId: c.id,
        apelido: dto.apelido || null,
        cep: dto.cep || null,
        logradouro: dto.logradouro || null,
        numero: dto.numero || null,
        complemento: dto.complemento || null,
        bairro: dto.bairro || null,
        bairroId: dto.bairroId || null,
        cidade: dto.cidade || null,
        referencia: dto.referencia || null,
        lat,
        lng,
        principal: dto.principal ?? primeiro,
      })
      .returning();
    if (e.principal) await this.marcarPrincipal(c.id, e.id);
    return this.enderecosDe(c.id);
  }

  async removerEndereco(cardapioToken: string, clienteToken: string | undefined, id: string) {
    const c = await this.clienteDoToken(cardapioToken, clienteToken);
    await this.db
      .delete(clienteEndereco)
      .where(and(eq(clienteEndereco.id, id), eq(clienteEndereco.clienteId, c.id)));
    return this.enderecosDe(c.id);
  }

  async definirPrincipal(cardapioToken: string, clienteToken: string | undefined, id: string) {
    const c = await this.clienteDoToken(cardapioToken, clienteToken);
    await this.marcarPrincipal(c.id, id);
    return this.enderecosDe(c.id);
  }

  private async marcarPrincipal(clienteId: string, enderecoId: string) {
    await this.db
      .update(clienteEndereco)
      .set({ principal: false })
      .where(eq(clienteEndereco.clienteId, clienteId));
    await this.db
      .update(clienteEndereco)
      .set({ principal: true })
      .where(and(eq(clienteEndereco.id, enderecoId), eq(clienteEndereco.clienteId, clienteId)));
  }

  // LGPD: apaga o cliente (endereços em cascata) e tira dos pedidos dele o nome, os telefones,
  // o endereço e o payload do canal — a NFC-e e o CPF da nota ficam (ver `esquecer-cliente.ts`).
  // Com pedido em andamento, recusa: a loja ainda precisa dos dados para entregar.
  async esquecer(cardapioToken: string, clienteToken?: string) {
    const c = await this.clienteDoToken(cardapioToken, clienteToken);
    let r: { pedidosAnonimizados: number; clienteApagado: boolean };
    try {
      r = await esquecerCliente(this.db, c.tenantId, c.id);
    } catch (e) {
      if (e instanceof PedidoEmAndamentoError) {
        // Erro esperado: o motivo fica no log (sem dado pessoal), a tela mostra o que fazer.
        new Logger('ClienteLgpd').warn(
          `esquecer: cliente ${c.id.slice(0, 8)} com pedido em andamento — exclusão adiada`,
        );
        throw new ConflictException(
          'Você tem um pedido em andamento nesta loja. Assim que ele for concluído, você pode excluir sua conta.',
        );
      }
      throw e;
    }
    // Prestação de contas do pedido do titular (sem dado pessoal: só o id que deixou de existir).
    await this.auditoria.registrar({
      tenantId: c.tenantId,
      atorTipo: 'cliente',
      tipo: 'lgpd',
      acao: 'cliente.esquecer',
      origem: 'cardapio',
      entidadeTipo: 'cliente',
      entidadeId: c.id,
      detalhe: { pedidosAnonimizados: r.pedidosAnonimizados },
    });
    return { ok: true };
  }

  // Itens de um pedido do cliente, para prefiler o carrinho ("pedir de novo").
  // Se o pedido foi um resgate de fidelidade e o cliente não tem mais prêmio
  // disponível para resgatar, bloqueia (não dá para repetir "de graça").
  async pedirDeNovo(cardapioToken: string, clienteToken: string | undefined, pedidoId: string) {
    const c = await this.clienteDoToken(cardapioToken, clienteToken);
    const [p] = await this.db
      .select({ itens: pedidoExterno.itens })
      .from(pedidoExterno)
      .where(and(eq(pedidoExterno.id, pedidoId), eq(pedidoExterno.clienteId, c.id)));
    if (!p) throw new NotFoundException('Pedido não encontrado.');

    // Foi resgate de fidelidade? (prêmio usado neste pedido)
    const [foiResgate] = await this.db
      .select({ id: fidelidadeResgate.id })
      .from(fidelidadeResgate)
      .where(
        and(
          eq(fidelidadeResgate.tenantId, c.tenantId),
          eq(fidelidadeResgate.status, 'usado'),
          eq(fidelidadeResgate.pedidoId, pedidoId),
        ),
      );
    if (foiResgate) {
      // Tem prêmio disponível para novo resgate? (disponivel ou já resgatado, ainda não usado)
      const tel = (c.telefone ?? '').replace(/\D/g, '');
      const disponiveis = tel
        ? await this.db
            .select({ id: fidelidadeResgate.id })
            .from(fidelidadeResgate)
            .where(
              and(
                eq(fidelidadeResgate.tenantId, c.tenantId),
                eq(fidelidadeResgate.telefone, tel),
                inArray(fidelidadeResgate.status, ['disponivel', 'resgatado']),
              ),
            )
        : [];
      if (disponiveis.length === 0) {
        throw new BadRequestException(
          'Este pedido foi um resgate de fidelidade e você não tem pontos para um novo resgate.',
        );
      }
    }
    // Ligados ao cardápio de hoje (ERR-1917): o pedido do Anota AI, do iFood e da 99 não traz `produtoId`, e as opções mudam de id.
    return { itens: await itensParaPedirDeNovo(this.db, c.tenantId, p.itens) };
  }

  // Carrega um pedido do cliente garantindo posse, com dados p/ solicitações.
  private async pedidoDoCliente(cardapioToken: string, clienteToken: string | undefined, pedidoId: string) {
    const c = await this.clienteDoToken(cardapioToken, clienteToken);
    const [p] = await this.db
      .select()
      .from(pedidoExterno)
      .where(and(eq(pedidoExterno.id, pedidoId), eq(pedidoExterno.clienteId, c.id)));
    if (!p) throw new NotFoundException('Pedido não encontrado.');
    return { cliente: c, pedido: p };
  }

  // Cliente pede o CANCELAMENTO do pedido (só enquanto ainda dá — antes de sair
  // para entrega). Não cancela na hora: abre um chamado no sino, e a equipe decide.
  async solicitarCancelamento(cardapioToken: string, clienteToken: string | undefined, pedidoId: string) {
    const { cliente: c, pedido: p } = await this.pedidoDoCliente(cardapioToken, clienteToken, pedidoId);
    if (['despachado', 'entregue', 'concluido', 'cancelado'].includes(p.status)) {
      throw new BadRequestException('Este pedido não pode mais ser cancelado.');
    }
    // Transparência: avisa o cliente o que ele PERDE ao cancelar (antes de confirmar).
    const avisos = await this.avisosCancelamento(c.tenantId, p.id);
    const chamado = await this.atendimento.abrir(c.tenantId, p.unidadeId ?? null, {
      tipo: 'cancelamento',
      cliente: c.nome ?? undefined,
      telefone: c.telefone ?? undefined,
      pedidoNumero: p.numero != null ? String(p.numero) : undefined,
      pedidoId: p.id,
      mensagem: 'Cliente solicitou o cancelamento do pedido pelo cardápio.',
      canal: 'cardapio',
    });
    return { ...(chamado as any), avisos };
  }

  // Mensagens do que o cliente perde ao cancelar: cashback GASTO (se a loja não
  // devolve) e os pontos de fidelidade GANHOS no pedido (perda fixa). Só leitura.
  private async avisosCancelamento(tenantId: string, pedidoId: string): Promise<string[]> {
    const avisos: string[] = [];
    const [cfgLoja] = await this.db
      .select({ estorna: cardapioConfig.cancelamentoEstornaCashback })
      .from(cardapioConfig)
      .where(eq(cardapioConfig.tenantId, tenantId))
      .limit(1);
    if (cfgLoja?.estorna === false) {
      const movs = await this.db
        .select({ delta: cashbackMovimento.delta })
        .from(cashbackMovimento)
        .where(
          and(
            eq(cashbackMovimento.tenantId, tenantId),
            eq(cashbackMovimento.pedidoId, pedidoId),
            eq(cashbackMovimento.origem, 'resgate'),
            eq(cashbackMovimento.tipo, 'valor'),
          ),
        );
      const gasto = movs.reduce((a, m) => a + -Number(m.delta), 0);
      const vales = await this.db
        .select({ id: cashbackVale.id })
        .from(cashbackVale)
        .where(
          and(
            eq(cashbackVale.tenantId, tenantId),
            eq(cashbackVale.pedidoId, pedidoId),
            eq(cashbackVale.status, 'usado'),
          ),
        );
      if (gasto > 0 || vales.length) {
        avisos.push(
          `Ao cancelar você NÃO recebe de volta o cashback usado` +
            `${gasto > 0 ? ` (R$ ${gasto.toFixed(2)})` : ''}` +
            `${vales.length ? ` e perde ${vales.length} vale(s) resgatado(s)` : ''}.`,
        );
      }
    }
    const pts = await this.db
      .select({ id: fidelidadePonto.id })
      .from(fidelidadePonto)
      .where(
        and(
          eq(fidelidadePonto.tenantId, tenantId),
          eq(fidelidadePonto.pedidoId, pedidoId),
          eq(fidelidadePonto.estornado, false),
        ),
      );
    if (pts.length) {
      avisos.push('Os pontos de fidelidade ganhos neste pedido serão cancelados ao cancelar o pedido.');
    }
    return avisos;
  }

  // Cliente pede uma ALTERAÇÃO (endereço / no pedido / forma de pagamento).
  // Só avisa a equipe no sino — a alteração em si é feita pela equipe.
  async solicitarAlteracao(
    cardapioToken: string,
    clienteToken: string | undefined,
    pedidoId: string,
    dto: { alvo?: string; detalhe?: string },
  ) {
    const { cliente: c, pedido: p } = await this.pedidoDoCliente(cardapioToken, clienteToken, pedidoId);
    if (['entregue', 'concluido', 'cancelado'].includes(p.status)) {
      throw new BadRequestException('Este pedido já foi finalizado.');
    }
    const alvoLabel: Record<string, string> = {
      endereco: 'endereço de entrega',
      pedido: 'itens do pedido',
      pagamento: 'forma de pagamento',
    };
    const alvo = alvoLabel[dto.alvo ?? ''] ?? 'o pedido';
    const detalhe = (dto.detalhe ?? '').trim();
    return this.atendimento.abrir(c.tenantId, p.unidadeId ?? null, {
      tipo: 'mudanca',
      cliente: c.nome ?? undefined,
      telefone: c.telefone ?? undefined,
      pedidoNumero: p.numero != null ? String(p.numero) : undefined,
      pedidoId: p.id,
      mensagem: `Cliente pediu alteração em ${alvo}${detalhe ? `: ${detalhe}` : '.'}`,
      canal: 'cardapio',
    });
  }
}
