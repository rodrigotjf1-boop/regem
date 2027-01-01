import { Injectable } from '@nestjs/common';
import { hojeISO } from '../../common/data';
import { comoAEmpresa, exigirAberta } from './comum';
import { ConsultasDaIaService, type Feita } from './consultas.service';
import { RECUSA_PARA_A_IA } from './consulta.contas';
import { catalogo } from './ferramentas';
import type { Ligacao } from './ligacoes.service';
import { comErro, comResultado, CORPO_MAXIMO, ERRO, lerMensagem, naAbertura, naDescoberta, type Cabecalhos, type Id, type Resposta } from './protocolo';

// A PORTA (fase VI3): a mensagem que chegou, já com a chave, a origem e o acesso conferidos (`porta.guard.ts`), vira a resposta. Tudo o que toca no banco
// roda como a empresa da ligação.

const TELA = 'O presidente da empresa resolve no Regem, em Configurações › Aplicativos conectados.';
const PARADAS: Record<'parada' | 'vencida' | 'sem_acesso' | 'falhou', string> = {
  parada: `Esta ligação parou sozinha, porque foram consultas demais em pouco tempo ou um acesso foi usado duas vezes. Nada foi lido. ${TELA}`,
  vencida: `Esta ligação venceu. Nada foi lido. ${TELA}`,
  sem_acesso: RECUSA_PARA_A_IA.acesso,
  falhou: 'O Regem não conseguiu ler agora. Nada saiu. Tente de novo em alguns minutos.',
};
const texto = (text: string): { type: 'text'; text: string }[] => [{ type: 'text', text }];

@Injectable()
export class PortaDaIaService {
  constructor(private readonly consultas: ConsultasDaIaService) {}

  async atender(l: Ligacao, cabecalhos: Cabecalhos, corpo: unknown, tamanho: number): Promise<Resposta> {
    exigirAberta();
    if (tamanho > CORPO_MAXIMO) return comErro(413, null, ERRO.pedido, 'O pedido é grande demais.');
    const p = lerMensagem(cabecalhos, corpo);
    switch (p.passo) {
      case 'responder': return p.resposta;
      case 'abrir': return comResultado(p.id, naAbertura(p.versao, hojeISO()), false);
      case 'descobrir': return comResultado(p.id, naDescoberta(hojeISO()), true);
      case 'listar': return comoAEmpresa(l.tenantId, () => this.listar(l, p.id, p.nova));
      case 'chamar': return comoAEmpresa(l.tenantId, async () => this.contar(p.id, p.nova, await this.consultas.chamar(l, p.ferramenta, p.argumentos)));
    }
  }

  /** O que muda a lista é o presidente, na tela: ninguém guarda a de ontem. */
  private async listar(l: Ligacao, id: Id, nova: boolean): Promise<Resposta> {
    const alcance = await this.consultas.alcanceAgora(l);
    return comResultado(id, { tools: alcance ? catalogo(alcance) : [], ...(nova ? { ttlMs: 0, cacheScope: 'private' } : {}) }, nova);
  }

  private contar(id: Id, nova: boolean, r: Feita): Resposta {
    if (r.fim === 'ok') return comResultado(id, { content: texto(JSON.stringify(r.dados)), structuredContent: r.dados, isError: false }, nova);
    // A consulta que não existe é erro do protocolo; o que a que existe não responde é resultado, para a IA contar à pessoa.
    if (r.fim === 'recusada' && !r.existe) return comErro(200, id, ERRO.parametros, RECUSA_PARA_A_IA[r.motivo]);
    return comResultado(id, { content: texto(r.fim === 'recusada' ? RECUSA_PARA_A_IA[r.motivo] : PARADAS[r.fim]), isError: true }, nova);
  }
}
