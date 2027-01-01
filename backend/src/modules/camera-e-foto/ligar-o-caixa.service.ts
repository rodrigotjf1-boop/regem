import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { chaveSegredosDisponivel } from '../../common/cifra-segredo';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { exigirOArquivo } from '../agenda-obrigacoes/arquivo-da-agenda';
import { lojasVisiveis } from '../cozinha/cozinha.comum';
import { aEquipeSabe, documentosQueValem, lerCameras } from '../dados-da-loja/cameras-lidas';
import { lojaLigadaAoCliente } from '../integracao-api/validar-token-integracao';
import { MidiaService, type UploadedFileLike } from '../midia/midia.service';
import type { AjustesDoCaixaDto, CienciaDoCaixaDto } from './dto/caixa.dto';
import { configuracaoDoRecorte } from './farol-recorte.cliente';
import { anotarCaixa, conflito, exigirCaixa, exigirPresidente, instante, lerAjuste, linhas, naoAchei, naVez, pedidoUsado, recusar, RelogioDaPeca, type AjusteDaPeca, type Executor } from './foto.comum';
import { avisoDizSozinha, avisoFalaDaCamera, O_QUE_FALTA_PARA_O_RECORTE, ondeValeSozinho, SOZINHOS_POR_DIA, SOZINHOS_POR_TURNO, type CasaDoRecorte, type FaltaDoRecorte } from './recorte-do-caixa';
import { lerGuarda, lerSozinho } from './recortes.leitura';

/** O que a equipe lê antes de a conferência começar. O presidente lê, muda o que quiser e publica. */
export const AVISO_A_EQUIPE = {
  titulo: 'A conferência do caixa',
  texto: [
    'O que muda',
    'Quando um turno tem muito mais cancelamento do que o comum daquele dia da semana, ou uma sangria sem o tipo dito, o Regem mostra ao presidente da empresa. Só ele vê.',
    '',
    'O que é olhado',
    'A hora, o número do pedido, o valor e o que o próprio caixa explica: o pedido refeito, o item que passou para outra mesa, a reclamação do cliente, a impressora que parou.',
    '',
    'A câmera do caixa',
    'Na hora de um cancelamento que ninguém explicou, ou de uma sangria sem o tipo dito, o presidente pode pedir a imagem da câmera, só da área do caixa. A empresa também pode deixar que essa imagem seja guardada sozinha quando o caso aparece, antes de alguém pedir.',
    'O rosto de todos é apagado dentro da loja, antes de a imagem sair. O vídeo continua no gravador da loja. Só o presidente abre a imagem.',
    '',
    'O que não é feito',
    'O Regem não diz quem estava no turno, não reconhece ninguém e não dá nota a ninguém. Um turno que fugiu do comum não prova nada: antes de concluir, o presidente ouve a equipe.',
    '',
    'Por quanto tempo fica',
    'Até 90 dias, com a imagem junto. Depois, só a contagem do mês.',
    '',
    'Se tiver dúvida, fale com o presidente da empresa.',
  ].join('\n'),
};
const TEXTO_NO_MINIMO = 80;
const NOME_DO_RELATORIO = 120;

export interface CaixaLigadoNaTela {
  ligado: boolean;
  aPartirDe: number;
  versao: number;
  /** As duas partes que precisam estar prontas antes de ligar. */
  ciencia: { pronta: boolean; titulo: string | null; confirmaram: number; de: number; lojas: { nome: string; confirmaram: number; de: number }[] };
  impacto: { pronto: boolean; nome: string | null; em: string | null; url: string | null };
  faltam: number;
  /** Por quantos dias o recorte do caso já explicado fica. */
  guardaRecorteDias: number;
  /** O que o recorte do balcão pede a mais. A conferência liga sem ele, e segue só com a hora. */
  recorte: {
    /** O aviso que a equipe confirma conta da câmera? */
    avisoFala: boolean;
    /** E conta que a imagem pode ser guardada sozinha? Quem leu um texto que mudou depois não leu este. */
    avisoDizSozinha: boolean;
    /** A chave da nuvem para guardar a imagem cifrada existe. É da DMS. */
    chave: boolean;
    lojas: { id: string; nome: string; placa: boolean; farol: boolean }[];
  };
  /** "Pedir o recorte quando o caso nasce" (OL4). Nasce desligado. */
  sozinho: {
    ligado: boolean;
    /** O que falta. Vazia: vale em pelo menos uma loja. Ligado e com falta: está parado, e nada é pedido. */
    falta: { o: FaltaDoRecorte; diz: string }[];
    /** As lojas em que ainda não vale. */
    fora: string[];
    porTurno: number;
    porDia: number;
  };
}
/** O que falta para o ajuste valer, com a frase de cada coisa. */
const doSozinho = (s: CasaDoRecorte): Pick<CaixaLigadoNaTela['sozinho'], 'falta' | 'fora'> => {
  const { falta, fora } = ondeValeSozinho(s);
  return { falta: falta.map((o) => ({ o, diz: O_QUE_FALTA_PARA_O_RECORTE[o] })), fora };
};
export interface AjustesDoCaixaNaTela extends CaixaLigadoNaTela {
  /** Os documentos publicados que valem em todas as lojas: um deles pode ser o aviso. */
  documentos: { id: string; titulo: string }[];
  documentoId: string | null;
  aviso: { titulo: string; texto: string };
}

/**
 * ANTES DE LIGAR (OL-8): a equipe sabe, e o relatório de impacto está guardado. Sem as duas partes, a conferência não liga, e a tela diz o que falta em
 * números, sem o nome de quem não leu. A ciência é a de sempre: o documento de Checklist & registros, com o "Li e entendi" de cada um.
 */
@Injectable()
export class LigarOCaixaService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly relogio: RelogioDaPeca,
    private readonly midia: MidiaService,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** A conferência é da empresa inteira: a ciência conta a equipe de todas as lojas, qualquer que seja a loja do seletor. */
  async situacao(ex: Executor, u: Pick<AuthUser, 'tenantId'>, aj?: AjusteDaPeca): Promise<CaixaLigadoNaTela> {
    const a = aj ?? (await lerAjuste(ex, u.tenantId));
    const lojas = await lojasVisiveis(ex, { tenantId: u.tenantId, categoria: 'presidente' }, null);
    const ciencia: CaixaLigadoNaTela['ciencia'] = { pronta: false, titulo: null, confirmaram: 0, de: 0, lojas: [] };
    let valeEmTodas = lojas.length > 0 && a.cienciaDocumentoId !== null;
    for (const l of a.cienciaDocumentoId ? lojas : []) {
      const s = await aEquipeSabe(ex, u.tenantId, l.id, a.cienciaDocumentoId);
      if (s.titulo === null) valeEmTodas = false;
      ciencia.titulo ??= s.titulo;
      ciencia.confirmaram += s.confirmaram;
      ciencia.de += s.de;
      ciencia.lojas.push({ nome: l.nome, confirmaram: s.confirmaram, de: s.de });
    }
    // O documento que saiu do ar numa loja não vale mais para ninguém: falta escolher outro.
    if (!valeEmTodas) Object.assign(ciencia, { titulo: null, confirmaram: 0, de: 0, lojas: [] });
    ciencia.pronta = valeEmTodas && ciencia.confirmaram >= ciencia.de;
    const impacto = { pronto: a.impactoRef !== null, nome: a.impactoNome, em: a.impactoEm === null ? null : new Date(a.impactoEm).toISOString(), url: a.impactoRef };
    const casa = { ligado: a.caixaLigado, ciencia, impacto, recorte: await this.oRecorte(ex, u.tenantId, lojas, valeEmTodas ? a.cienciaDocumentoId : null) };
    return {
      ...casa, aPartirDe: a.aPartirDe, versao: a.versao, faltam: Number(!ciencia.pronta) + Number(!impacto.pronto), guardaRecorteDias: await lerGuarda(ex, u.tenantId),
      sozinho: { ligado: (await lerSozinho(ex, u.tenantId)).ligado, ...doSozinho(casa), porTurno: SOZINHOS_POR_TURNO, porDia: SOZINHOS_POR_DIA },
    };
  }
  /** A placa na área do caixa é a que a loja marcou em Dados e câmeras; a ligação com o Farol, a mesma régua da porta de integração (V75). */
  private async oRecorte(ex: Executor, tenantId: string, lojas: readonly { id: string; nome: string }[], documentoId: string | null): Promise<CaixaLigadoNaTela['recorte']> {
    const cameras = await lerCameras(ex, tenantId, lojas.map((l) => l.id));
    const configurado = configuracaoDoRecorte() !== null;
    const saida: CaixaLigadoNaTela['recorte'] = { avisoFala: false, avisoDizSozinha: false, chave: chaveSegredosDisponivel(), lojas: [] };
    if (documentoId) {
      // O documento editado no lugar continua na mesma versão: a ciência dada antes da edição é do texto de antes.
      const [d] = linhas(
        await ex.execute(sql`
          select d.conteudo->>'texto' as texto,
                 exists (select 1 from ciencia k where k.tenant_id = d.tenant_id and k.documento_id = d.id and k.versao = d.versao and k.data < d.updated_at) as "lidoAntes"
            from documento_controlado d where d.id = ${documentoId}::uuid and d.tenant_id = ${tenantId}::uuid`),
      );
      saida.avisoFala = !!d && avisoFalaDaCamera(d.texto ?? null);
      saida.avisoDizSozinha = !!d && !d.lidoAntes && avisoDizSozinha(d.texto ?? null);
    }
    for (const l of lojas) {
      saida.lojas.push({
        id: l.id, nome: l.nome, placa: !!cameras.get(l.id)?.placas.some((p) => p.lugar === 'caixa' && p.postaEm), farol: configurado && (await lojaLigadaAoCliente(ex, 'farol', l.id))?.tenantId === tenantId,
      });
    }
    return saida;
  }

  async ler(u: AuthUser): Promise<AjustesDoCaixaNaTela> {
    exigirCaixa();
    exigirPresidente(u);
    const a = await lerAjuste(this.db, u.tenantId);
    return { ...(await this.situacao(this.db, u, a)), documentos: await this.osDocumentos(this.db, u.tenantId), documentoId: a.cienciaDocumentoId, aviso: AVISO_A_EQUIPE };
  }
  /** Só o que vale em todas as lojas: a conferência é da empresa inteira. */
  private async osDocumentos(ex: Executor, tenantId: string): Promise<{ id: string; titulo: string }[]> {
    const lojas = await lojasVisiveis(ex, { tenantId, categoria: 'presidente' }, null);
    if (!lojas.length) return [];
    const emTodas = sql.join(lojas.map((l) => documentosQueValem(tenantId, l.id)), sql` and `);
    return linhas(await ex.execute(sql`select d.id::text as id, d.titulo from documento_controlado d where ${emTodas} order by d.publicado_em desc nulls last, d.id limit 100`)).map((l) => ({ id: l.id, titulo: l.titulo }));
  }

  /**
   * Ligar, desligar e a partir de quantos. Ligar confere as partes de novo, na mesma gravação; desligar nunca pede nada. O recorte que nasce com o caso só
   * liga com a casa toda em ordem em pelo menos uma loja, e a conferência desligada o desliga junto: ligá-la de novo não o traz de volta.
   */
  async mudar(u: AuthUser, d: AjustesDoCaixaDto): Promise<AjustesDoCaixaNaTela> {
    exigirCaixa();
    exigirPresidente(u);
    await naVez(this.db, 'caixa', u.tenantId, async (tx) => {
      const antes = await this.travado(tx, u.tenantId);
      const [guarda, sozinho] = [await lerGuarda(tx, u.tenantId), (await lerSozinho(tx, u.tenantId)).ligado];
      const novo = { ligado: d.ligado ?? antes.caixaLigado, aPartirDe: d.aPartirDe ?? antes.aPartirDe, guardaRecorteDias: d.guardaRecorteDias ?? guarda, pedeSozinho: d.pedeSozinho ?? sozinho };
      if (!novo.ligado && !d.pedeSozinho) novo.pedeSozinho = false;
      if (novo.ligado === antes.caixaLigado && novo.aPartirDe === antes.aPartirDe && novo.guardaRecorteDias === guarda && novo.pedeSozinho === sozinho) return;
      if (antes.versao !== d.versao) throw conflito('Os ajustes mudaram depois que você abriu. Nada foi gravado: confira de novo.', 'MUDOU', { ajustes: await this.situacao(tx, u, antes) });
      const [liga, ligaSozinho] = [novo.ligado && !antes.caixaLigado, novo.pedeSozinho && (!sozinho || !novo.ligado)];
      if (liga || ligaSozinho) {
        const agora = await this.situacao(tx, u, antes);
        if (liga && agora.faltam) throw conflito('Ainda não dá para ligar. Veja o que falta.', 'FALTA_PARA_LIGAR', { ajustes: agora });
        const { falta } = doSozinho({ ...agora, ligado: novo.ligado });
        if (ligaSozinho && falta.length) throw conflito(`Ainda não dá para pedir o recorte quando o caso nasce. ${falta[0].diz}`, 'FALTA_PARA_O_SOZINHO', { falta, ajustes: agora });
      }
      await tx.execute(sql`
        update camera_foto_ajuste set caixa_ligado = ${novo.ligado}, caixa_ligado_em = ${liga ? instante(this.relogio.agora()) : sql`caixa_ligado_em`}, a_partir_de = ${novo.aPartirDe}, versao = versao + 1,
               updated_at = clock_timestamp() where tenant_id = ${u.tenantId}::uuid`);
      if (novo.guardaRecorteDias !== guarda || novo.pedeSozinho !== sozinho)
        await tx.execute(sql`
          insert into caixa_recorte_ajuste as a (tenant_id, guarda_dias, pede_sozinho, pede_sozinho_em)
          values (${u.tenantId}::uuid, ${novo.guardaRecorteDias}, ${novo.pedeSozinho}, ${ligaSozinho ? instante(this.relogio.agora()) : null})
          on conflict (tenant_id) do update set guarda_dias = excluded.guarda_dias, pede_sozinho = excluded.pede_sozinho, pede_sozinho_em = coalesce(excluded.pede_sozinho_em, a.pede_sozinho_em),
                 updated_at = clock_timestamp()`);
      const [desliga, mudouSozinho] = [!novo.ligado && antes.caixaLigado, novo.pedeSozinho !== sozinho];
      await anotarCaixa(this.auditoria, tx, u, liga ? 'ligou' : desliga ? 'desligou' : !mudouSozinho ? 'ajustes' : novo.pedeSozinho ? 'sozinho_ligou' : 'sozinho_desligou', novo, {
        unidadeId: null, tipo: 'camera_foto_ajuste', id: u.tenantId,
      });
    });
    return this.ler(u);
  }

  /** O aviso que a equipe confirma: um documento que já existe, ou o texto que o presidente acabou de ler, publicado para todas as lojas. */
  async ciencia(u: AuthUser, d: CienciaDoCaixaDto): Promise<AjustesDoCaixaNaTela> {
    exigirCaixa();
    exigirPresidente(u);
    const texto = String(d.texto ?? '').replace(/\r\n?/g, '\n').trim();
    if (d.documentoId ? d.texto !== undefined || d.id !== undefined : d.id === undefined) recusar('Escolha um documento, ou publique o texto.', 'ESCOLHA_UM');
    if (!d.documentoId && texto.length < TEXTO_NO_MINIMO) recusar('O texto está curto. Diga à equipe o que muda, o que é olhado e por quanto tempo fica.', 'TEXTO_CURTO');
    await naVez(this.db, 'caixa', u.tenantId, async (tx) => {
      const antes = await this.travado(tx, u.tenantId);
      const id = String(d.documentoId ?? d.id).toLowerCase();
      if (!d.documentoId) await this.publicar(tx, u.tenantId, id, texto);
      if (antes.cienciaDocumentoId === id) return;
      if (antes.versao !== d.versao) throw conflito('Os ajustes mudaram depois que você abriu. Nada foi gravado: confira de novo.', 'MUDOU', { ajustes: await this.situacao(tx, u, antes) });
      if (!(await this.osDocumentos(tx, u.tenantId)).some((x) => x.id === id)) throw naoAchei('Este documento não vale em todas as lojas. Escolha outro.', 'DOCUMENTO_NAO_VALE');
      await tx.execute(sql`update camera_foto_ajuste set ciencia_documento_id = ${id}::uuid, versao = versao + 1, updated_at = clock_timestamp() where tenant_id = ${u.tenantId}::uuid`);
      await anotarCaixa(this.auditoria, tx, u, 'ciencia', { publicou: !d.documentoId }, { unidadeId: null, tipo: 'documento_controlado', id });
    });
    return this.ler(u);
  }
  /** O id vem da tela: dois toques, um documento. */
  private async publicar(tx: Executor, tenantId: string, id: string, texto: string): Promise<void> {
    const [novo] = linhas(
      await tx.execute(sql`
        insert into documento_controlado (id, tenant_id, unidade_id, tipo, titulo, escopo, versao, estado, conteudo, publicado_em)
        values (${id}::uuid, ${tenantId}::uuid, null, 'comunicado', ${AVISO_A_EQUIPE.titulo}, 'Toda a equipe', 1, 'vigente', ${JSON.stringify({ texto })}::jsonb, ${instante(this.relogio.agora())})
        on conflict (id) do nothing returning id::text as id`),
    );
    if (novo) return;
    const [ja] = linhas(await tx.execute(sql`select conteudo->>'texto' as texto from documento_controlado where id = ${id}::uuid and tenant_id = ${tenantId}::uuid`));
    if (!ja || ja.texto !== texto) throw pedidoUsado();
  }

  /** O relatório de impacto: o arquivo que o advogado ou o presidente escreveu. O envio vem antes da gravação: rede nunca fica dentro dela (V167). */
  async impacto(u: AuthUser, arquivo: UploadedFileLike | undefined): Promise<AjustesDoCaixaNaTela> {
    exigirCaixa();
    exigirPresidente(u);
    const bom = exigirOArquivo(arquivo);
    const nome = String(bom.originalname ?? '').replace(/[\s\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, NOME_DO_RELATORIO) || 'Relatório de impacto';
    const { url } = await this.midia.uploadDocumento(u.tenantId, bom.buffer);
    await naVez(this.db, 'caixa', u.tenantId, async (tx) => {
      await this.travado(tx, u.tenantId);
      await tx.execute(sql`
        update camera_foto_ajuste set impacto_ref = ${url}, impacto_nome = ${nome}, impacto_em = ${instante(this.relogio.agora())}, versao = versao + 1, updated_at = clock_timestamp()
         where tenant_id = ${u.tenantId}::uuid`);
      await anotarCaixa(this.auditoria, tx, u, 'impacto', { guardou: true }, { unidadeId: null, tipo: 'camera_foto_ajuste', id: u.tenantId });
    });
    return this.ler(u);
  }

  /** A linha dos ajustes presa até o fim da gravação. Ela também é das fotos, que gravam noutra vez: sem a trava, uma apagaria a versão da outra. */
  private async travado(tx: Executor, tenantId: string): Promise<AjusteDaPeca> {
    await tx.execute(sql`insert into camera_foto_ajuste (tenant_id, versao) values (${tenantId}::uuid, 0) on conflict (tenant_id) do nothing`);
    await tx.execute(sql`select 1 from camera_foto_ajuste where tenant_id = ${tenantId}::uuid for update`);
    return lerAjuste(tx, tenantId);
  }
}
