import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { decifrarBytes } from '../../common/cifra-segredo';
import { pontoDaLoja } from '../../common/ponto-da-loja';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { conexaoNemAbriu } from '../integracoes/ifood/ifood.service';
import { linhas } from './comum';
import {
  acharCidade, cabecalhos, CAMINHO_DA_COTACAO, CAMINHO_DAS_CIDADES, CAMINHO_DO_CHAMADO, caminhoDaCorrida, caminhoDoEntregador, corpoDaCotacao, corpoDoChamado, ENDERECO_DA_LALAMOVE,
  enderecoEmTexto, erroDaLalamove, lerCidades, lerCorridaDaLalamove, lerCotacaoDaLalamove, nomeDoEntregador, pontosDaCorrida, recusaDaLalamove, semALalamove, telefoneE164,
  type Ambiente, type Cidade, type CorridaNaLalamove, type CredencialDaLalamove, type Parada,
} from './corpo-da-lalamove';
import type { Destino } from './corpo-do-ifood';
import type { Chamou, NaoDeu, Recusou } from './porta.service';
import type { PrecoDoServico } from './portas.service';

/** Uma resposta que demora mais do que isto é tratada como perdida. */
const PRAZO_MS = 12_000;
/** As cidades e os serviços mudam pouco: lidos uma vez por dia. */
const CIDADES_VALEM_MS = 24 * 3_600_000;

const NAO_RESPONDEU = 'A Lalamove não respondeu. Tente de novo daqui a pouco.';
const semServico = (codigo: string, frase: string): Recusou => ({ ok: false, semServico: true, recusa: { codigo, da: 'loja', frase }, frase });
const SEM_CHAVE = semServico('SEM_CHAVE', 'Esta loja ainda não está ligada à Lalamove no Regem. Fale com o suporte do Regem.');
const SEM_PONTO = semServico('SEM_PONTO_DA_LOJA', 'Falta o ponto da loja no mapa. Marque em Configurações › Loja.');
/** Um quilômetro, em graus: ela não dá preço para ir da loja à própria loja. */
const AO_LADO = 0.009;
/** Do pedido, e não da loja: os outros pedidos seguem com preço. */
const SEM_ENDERECO: Recusou = (({ frase }) => ({ ok: false, semServico: false, recusa: { codigo: 'SEM_ENDERECO', da: 'pedido', frase }, frase }))({ frase: 'Falta o endereço do cliente.' });
const SEM_TELEFONE = semServico('SEM_TELEFONE_DA_LOJA', 'Falta o telefone da loja, que a Lalamove passa ao entregador. Preencha em Configurações › Loja.');

type Resposta = { saiu: false } | { saiu: true; status: number | null; corpo: unknown };
type Origem = { nome: string; telefone: string; cidade: string | null; lat: number; lng: number; endereco: string };

/** A credencial guardada, aberta. Lança quando não abre: a chave do servidor mudou, ou o texto foi mexido. */
export function abrirCredencial(cifrada: string, ambiente: string): CredencialDaLalamove {
  const x = JSON.parse(decifrarBytes(cifrada).toString('utf8')) as { chave?: unknown; segredo?: unknown };
  if (typeof x.chave !== 'string' || typeof x.segredo !== 'string' || !x.chave || !x.segredo) throw new Error('credencial incompleta');
  return { chave: x.chave, segredo: x.segredo, ambiente: ambiente === 'teste' ? 'teste' : 'producao' };
}

/**
 * A CONVERSA COM A LALAMOVE (EF3), irmã de `porta.service.ts`. O que mandar e o que a resposta quer dizer estão em `corpo-da-lalamove.ts`. A conta é de
 * cada loja, pré-paga, e a credencial entra pelo console da distribuição. Nunca grava, nunca lança e nunca escreve a chave num log. Sem a credencial,
 * nada sai daqui.
 */
@Injectable()
export class PortaDaLalamoveService {
  private readonly log = new Logger('Lalamove');
  private readonly cidades = new Map<Ambiente, { ate: number; lidas: Promise<Cidade[] | null> }>();

  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  private async credencial(tenantId: string, lojaId: string): Promise<CredencialDaLalamove | null> {
    const [l] = linhas(
      await this.db.execute(sql`
        select credencial, ambiente from entrega_fora_servico
         where tenant_id = ${tenantId}::uuid and unidade_id = ${lojaId}::uuid and servico = 'lalamove' and credencial is not null`),
    );
    if (!l) return null;
    try {
      return abrirCredencial(l.credencial, l.ambiente);
    } catch {
      this.log.error(`a credencial da loja ${lojaId} não abriu: cadastre de novo no console`);
      return null;
    }
  }

  private async rede(c: CredencialDaLalamove, metodo: 'GET' | 'POST' | 'DELETE', caminho: string, corpo?: unknown): Promise<Resposta> {
    const texto = corpo === undefined ? '' : JSON.stringify(corpo);
    try {
      const res = await fetch(`${ENDERECO_DA_LALAMOVE[c.ambiente]}${caminho}`, {
        method: metodo, headers: cabecalhos(c, Date.now(), metodo, caminho, texto, randomUUID()), ...(texto ? { body: texto } : {}), redirect: 'manual', signal: AbortSignal.timeout(PRAZO_MS),
      });
      const lido = await res.text().catch(() => null);
      let dito: unknown = null;
      try {
        dito = lido ? JSON.parse(lido) : null;
      } catch {
        dito = null;
      }
      if (res.status >= 400) this.log.warn(`${metodo} ${caminho.split('/').slice(0, 3).join('/')}: ${res.status} ${erroDaLalamove(dito) ?? 'sem código'}`);
      return { saiu: true, status: res.status, corpo: dito };
    } catch (e) {
      return conexaoNemAbriu(e) ? { saiu: false } : { saiu: true, status: null, corpo: null };
    }
  }

  /** As cidades que ela atende. Nulo: não respondeu (e a próxima tenta de novo). Uma recusa volta inteira, para a pessoa saber por quê. */
  private async lerAsCidades(c: CredencialDaLalamove): Promise<Cidade[] | Recusou | null> {
    const guardada = this.cidades.get(c.ambiente);
    if (guardada && guardada.ate > Date.now()) {
      const lidas = await guardada.lidas;
      if (lidas) return lidas;
    }
    let recusa: Recusou | null = null;
    const lidas = this.rede(c, 'GET', CAMINHO_DAS_CIDADES).then((r) => {
      if (r.saiu && r.status === 200) {
        const l = lerCidades(r.corpo);
        return l.length ? l : null;
      }
      if (r.saiu && r.status != null && r.status >= 400 && r.status < 500) recusa = recusou(r.status, r.corpo);
      return null;
    });
    this.cidades.set(c.ambiente, { ate: Date.now() + CIDADES_VALEM_MS, lidas });
    const l = await lidas;
    if (l) return l;
    this.cidades.delete(c.ambiente);
    return recusa;
  }

  /** O console confere a credencial antes de guardar: a lista das cidades não chama ninguém e não custa nada. */
  async conferirCredencial(c: CredencialDaLalamove): Promise<'serve' | 'recusada' | 'nao_respondeu'> {
    const r = await this.rede(c, 'GET', CAMINHO_DAS_CIDADES);
    if (!r.saiu || r.status == null || r.status >= 500 || r.status === 429) return 'nao_respondeu';
    return r.status === 200 ? 'serve' : 'recusada';
  }

  /** De onde sai: o nome, o telefone e o endereço de Configurações › Loja (a linha da loja; sem ela, a da empresa). */
  private async origem(tenantId: string, lojaId: string): Promise<Origem | Recusou> {
    const ponto = await pontoDaLoja(this.db, tenantId, lojaId);
    if (!ponto) return SEM_PONTO;
    const [l] = linhas(
      await this.db.execute(sql`
        select coalesce(nullif(trim(c.nome_publico), ''), u.nome) as nome, c.contato_loja as contato, c.whatsapp, c.end_rua as rua, c.end_numero as numero, c.end_bairro as bairro,
               c.end_cidade as cidade, c.end_estado as uf, c.end_cep as cep
          from unidade u
          left join lateral (select * from cardapio_config x where x.tenant_id = u.tenant_id and (x.unidade_id = u.id or x.unidade_id is null) order by (x.unidade_id is null), x.unidade_id limit 1) c on true
         where u.id = ${lojaId}::uuid and u.tenant_id = ${tenantId}::uuid`),
    );
    const telefone = telefoneE164(l?.contato) ?? telefoneE164(l?.whatsapp);
    if (!l || !telefone) return SEM_TELEFONE;
    return { nome: String(l.nome), telefone, cidade: l.cidade ?? null, ...ponto, endereco: enderecoEmTexto({ rua: l.rua, numero: l.numero, bairro: l.bairro, cidade: l.cidade, uf: l.uf, cep: l.cep }) || String(l.nome) };
  }

  /** O preço de levar a um endereço, ou aos dois, na ordem dada. Não chama ninguém. */
  preco(tenantId: string, lojaId: string, destinos: readonly Destino[]): Promise<{ ok: true; cotacao: PrecoDoServico } | Recusou | NaoDeu> {
    return this.cotar(tenantId, lojaId, (de) => pontosDaCorrida(de, destinos));
  }

  /** A prova de que ela atende esta loja: o preço até um ponto ao lado. É a única pergunta em que o destino leva o endereço da loja, e dela nunca sai um chamado. */
  conferir(tenantId: string, lojaId: string): Promise<{ ok: true; cotacao: PrecoDoServico } | Recusou | NaoDeu> {
    return this.cotar(tenantId, lojaId, (de) => [de, { ...de, lat: de.lat + AO_LADO }]);
  }

  private async cotar(tenantId: string, lojaId: string, pontos: (de: Origem) => Parada[] | null): Promise<{ ok: true; cotacao: PrecoDoServico } | Recusou | NaoDeu> {
    const naoDeu: NaoDeu = { ok: false, recusa: null, frase: NAO_RESPONDEU };
    const c = await this.credencial(tenantId, lojaId);
    if (!c) return SEM_CHAVE;
    const de = await this.origem(tenantId, lojaId);
    if ('ok' in de) return de;
    const paradas = pontos(de);
    if (!paradas) return SEM_ENDERECO;
    const cidades = await this.lerAsCidades(c);
    if (!cidades) return naoDeu;
    if (!Array.isArray(cidades)) return cidades;
    const cidade = acharCidade(cidades, de.cidade);
    if (!cidade) return semServico('CIDADE_FORA', de.cidade ? `A Lalamove não atende ${de.cidade}.` : 'Falta a cidade da loja. Preencha em Configurações › Loja.');
    if (!cidade.moto) return semServico('SEM_MOTO', `A Lalamove não tem moto em ${cidade.nome}.`);
    const r = await this.rede(c, 'POST', CAMINHO_DA_COTACAO, corpoDaCotacao(cidade.moto, paradas));
    if (!r.saiu || r.status == null || r.status >= 500 || r.status < 200 || (r.status >= 300 && r.status < 400)) return naoDeu;
    if (r.status >= 400) return recusou(r.status, r.corpo);
    const q = lerCotacaoDaLalamove(r.corpo, paradas.length);
    return q ? { ok: true, cotacao: { ...q, entregaMaxS: null } } : { ok: false, recusa: null, frase: 'A Lalamove não informou o preço inteiro. Tente de novo.' };
  }

  /**
   * Chama. Ela não tem chave de repetição: tudo o que não for um "sim" ou um "não" claro é dúvida, e da dúvida nunca sai outro chamado. O código da
   * corrida vai em `metadata`, para a pessoa achar no painel dela.
   */
  async chamar(tenantId: string, lojaId: string, destinos: readonly Destino[], x: { cotacaoId: string; paradas: readonly string[]; corridaId: string }): Promise<Chamou> {
    const c = await this.credencial(tenantId, lojaId);
    if (!c) return { foi: 'nao', frase: SEM_CHAVE.frase, semServico: true };
    const de = await this.origem(tenantId, lojaId);
    if ('ok' in de) return { foi: 'nao', frase: de.frase, semServico: true };
    if (x.paradas.length !== destinos.length + 1) return { foi: 'nao', frase: 'O preço da Lalamove venceu. Peça outro.', semServico: false };
    const r = await this.rede(c, 'POST', CAMINHO_DO_CHAMADO, corpoDoChamado(de, destinos, x));
    if (!r.saiu) return { foi: 'nao', frase: NAO_RESPONDEU, semServico: false };
    if (r.status == null || r.status >= 500 || r.status < 200 || (r.status >= 300 && r.status < 400) || [408, 409, 425].includes(r.status)) return { foi: 'duvida' };
    if (r.status >= 400) {
      const e = recusou(r.status, r.corpo);
      return { foi: 'nao', frase: e.frase, semServico: e.semServico };
    }
    const nova = lerCorridaDaLalamove(r.corpo);
    return nova ? { foi: 'sim', externoId: nova.id, rastreioUrl: nova.rastreioUrl } : { foi: 'duvida' };
  }

  /** A corrida como ela a tem agora. `nao_achou`: ela diz que não existe. Nulo: não respondeu. */
  async situacao(tenantId: string, lojaId: string, externoId: string): Promise<CorridaNaLalamove | 'nao_achou' | null> {
    const c = await this.credencial(tenantId, lojaId);
    if (!c) return null;
    const r = await this.rede(c, 'GET', caminhoDaCorrida(externoId));
    if (!r.saiu || r.status == null) return null;
    if (r.status === 404 || erroDaLalamove(r.corpo) === 'ERR_ORDER_NOT_FOUND') return 'nao_achou';
    return r.status === 200 ? lerCorridaDaLalamove(r.corpo) : null;
  }

  /** O primeiro nome de quem leva. Nulo: não deu para saber agora. */
  async entregador(tenantId: string, lojaId: string, externoId: string, entregadorId: string): Promise<string | null> {
    const c = await this.credencial(tenantId, lojaId);
    if (!c) return null;
    const r = await this.rede(c, 'GET', caminhoDoEntregador(externoId, entregadorId));
    return r.saiu && r.status === 200 ? nomeDoEntregador(r.corpo) : null;
  }

  /** `pediu`: ela cancelou. Só deixa antes do aceite, ou até 5 minutos depois dele. */
  async cancelar(tenantId: string, lojaId: string, externoId: string): Promise<{ foi: 'pediu' | 'duvida' } | { foi: 'nao'; frase: string }> {
    const c = await this.credencial(tenantId, lojaId);
    if (!c) return { foi: 'nao', frase: SEM_CHAVE.frase };
    const r = await this.rede(c, 'DELETE', caminhoDaCorrida(externoId));
    if (!r.saiu) return { foi: 'nao', frase: NAO_RESPONDEU };
    if (r.status == null || r.status >= 500 || r.status === 408 || (r.status >= 300 && r.status < 400)) return { foi: 'duvida' };
    if (r.status < 300) return { foi: 'pediu' };
    return {
      foi: 'nao',
      frase: erroDaLalamove(r.corpo) === 'ERR_CANCELLATION_FORBIDDEN' || r.status === 409
        ? 'A Lalamove só deixa cancelar até 5 minutos depois de um entregador aceitar. Fale com ela pelo painel da Lalamove.'
        : 'A Lalamove não deixou cancelar esta corrida agora. Confira no painel da Lalamove.',
    };
  }
}

function recusou(status: number, corpo: unknown): Recusou {
  const recusa = recusaDaLalamove(status, corpo);
  return { ok: false, recusa, semServico: semALalamove(recusa), frase: recusa.frase };
}
