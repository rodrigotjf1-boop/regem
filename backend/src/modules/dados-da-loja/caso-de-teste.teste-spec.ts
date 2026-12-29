import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { Permissoes, perfilPadrao } from '../../auth/permissoes';
import type { LojaDeTeste } from './a-loja-de-teste.teste-spec';
import { naLoja } from './dados.frases';
import type { NovoCasoDto } from './dto/casos.dto';

// SÓ PARA AS SPECS do caso de vazamento com Postgres: o corpo da tela, o caso de há pouco, o correio de mentira e a limpeza entre um teste e outro.

/** "Sumiu ou vazou", com o celular do protótipo: furtado na terça, 18/05, às 21:50; a loja soube às 22:05. */
export const oCelular = (d: Partial<NovoCasoDto> = {}): NovoCasoDto => ({
  chave: randomUUID(), oQue: 'aparelho', aparelho: 'celular', como: 'furtado', foiDia: '2027-05-18', foiHora: '21:50', soubeDia: '2027-05-18', soubeHora: '22:05', ...d,
});
/** Sem aparelho: o WhatsApp clonado, o dado com a pessoa errada, o que ficou à vista. */
export const semAparelho = (oQue: Exclude<NovoCasoDto['oQue'], 'aparelho'>, d: Partial<NovoCasoDto> = {}): NovoCasoDto => ({
  chave: randomUUID(), oQue, soubeDia: '2027-05-18', soubeHora: '22:05', ...d,
});
/** Há tantos minutos, no relógio da loja. */
export const ha = (minutos: number): { dia: string; hora: string } => naLoja(new Date(Date.now() - minutos * 60_000), 'America/Sao_Paulo');
/** O mesmo celular, sumido há duas horas: o que o Regem faz (cortar a sessão, desligar o aparelho) tem a hora do banco, que é a de hoje, e não a da história. */
export const haPouco = (d: Partial<NovoCasoDto> = {}): NovoCasoDto => {
  const [foi, soube] = [ha(120), ha(90)];
  return oCelular({ foiDia: foi.dia, foiHora: foi.hora, soubeDia: soube.dia, soubeHora: soube.hora, ...d });
};

/** A mesma pessoa com o perfil padrão do gerente, que abre "Servidor local"; ou com o que o teste quiser mudar nele. */
export const comPerfil = (u: AuthUser, d: Partial<Permissoes> = {}): AuthUser => ({ ...u, permissoes: { ...perfilPadrao('gerente').permissoes, ...d } });

/**
 * O banco grava com o relógio de hoje, e a história se passa em maio de 2027: o que acabou de ser gravado neste caso vai para a hora dela. Vai junto o
 * que o Regem fez fora dele (o corte das sessões, o aparelho desligado): é de lá que sai o "feito" desses passos.
 */
export const naHoraDoCaso = (l: LojaDeTeste, id: string, quando: Date): Promise<void> =>
  l.semTravas(async (c) => {
    const muda = (tabela: string, coluna: string, onde: string) =>
      c.query(`update ${tabela} set ${coluna} = $2 where ${onde} and ${coluna} between now() - interval '10 minutes' and now() + interval '1 minute'`, [id, quando]);
    await muda('dados_caso', 'criado_em', 'id = $1');
    for (const [tabela, coluna] of [['dados_caso_evento', 'criado_em'], ['dados_caso_envio', 'criado_em'], ['dados_caso_envio', 'resolvido_em'], ['dados_anexo', 'criado_em']]) await muda(tabela, coluna, 'caso_id = $1');
    const doCaso = (coluna: string) => `(select ${coluna} from dados_caso where id = $1)`;
    await muda('sessao_corte', 'desde', `id = ${doCaso('usava_id')}`);
    await muda('equipamento', 'revogado_em', `id = ${doCaso('equipamento_id')}`);
    await muda('audit_log', 'created_at', `entidade_id in (${doCaso('usava_id')}, ${doCaso('equipamento_id')})`);
  });

/** A linha do caso, para forçar o cruzamento. */
export const LINHA_DO_CASO = (id: string): [string, unknown[]] => ['select 1 from dados_caso where id = $1 for update', [id]];
/** Pela porta ninguém apaga um caso: entre um teste e outro, só por fora das travas do banco. */
export const semCasos = (l: LojaDeTeste): Promise<void> =>
  l.semTravas(async (c) => {
    for (const t of ['dados_anexo', 'dados_caso_envio', 'dados_caso_evento', 'dados_caso', 'dados_pin', 'dados_ajuste']) await c.query(`delete from ${t} where tenant_id in ($1, $2)`, [l.T, l.OUTRA]);
  });
export const oCaso = async (l: LojaDeTeste, id: string) => (await l.q(`select * from dados_caso where id = $1`, [id]))[0];
export const eventosDoCaso = (l: LojaDeTeste, id: string) => l.q(`select tipo, por_id, por_nome, detalhe from dados_caso_evento where caso_id = $1 order by ordem`, [id]);

export interface Carta { para: string; assunto: string; texto: string; html: string; responderPara?: string; chave?: string }
/**
 * O e-mail de mentira: nada sai para fora. Guarda o que sairia e responde como o teste mandar (o número da resposta, ou "cai": a conexão se perdeu
 * no meio). `segura`: enquanto ela não acaba, o e-mail fica esperando resposta.
 */
export function correioDeMentira() {
  const saiu: Carta[] = [];
  const c = { saiu, responde: 200 as number | 'cai', segura: null as Promise<unknown> | null };
  const antes = process.env.RESEND_API_KEY;
  const espiao = jest.spyOn(globalThis, 'fetch').mockImplementation(async (_endereco, pedido) => {
    const b = JSON.parse(String(pedido?.body));
    await c.segura;
    if (c.responde === 'cai') throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } });
    if (c.responde === 200) {
      const chave = (pedido?.headers as Record<string, string>)['Idempotency-Key'];
      saiu.push({ para: b.to[0], assunto: b.subject, texto: b.text, html: b.html, ...(b.reply_to ? { responderPara: b.reply_to } : {}), ...(chave ? { chave } : {}) });
    }
    return new Response(JSON.stringify({ id: 'e1' }), { status: c.responde });
  });
  return Object.assign(c, {
    limpar: () => {
      saiu.length = 0;
      Object.assign(c, { responde: 200, segura: null });
      process.env.RESEND_API_KEY = 're_de_mentira';
    },
    fechar: () => {
      espiao.mockRestore();
      if (antes === undefined) delete process.env.RESEND_API_KEY;
      else process.env.RESEND_API_KEY = antes;
    },
  });
}
