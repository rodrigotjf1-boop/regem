import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { abrirOsContratos, ALUGUEL, ALUGUEL_EM_DUVIDA, type LojaDosContratos, SEGURO } from '../contratos-da-loja/a-loja-dos-contratos.teste-spec';
import { ContratosParaAvisarService } from '../contratos-da-loja/contratos-para-avisar.service';
import { semOsDoContrato } from './mister-avisos-contratos';
import { situacoesDosContratosNaVolta } from './mister-avisos-contratos.leitura';
import { MisterAvisosConfigService } from './mister-avisos-config.service';
import { MisterAvisosService } from './mister-avisos.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS AVISOS DOS CONTRATOS COM O BANCO DE VERDADE (CX-11): a leitura, a volta dos avisos, a regra de quem recebe e o silêncio do aviso do papel são os
// serviços de verdade; o WhatsApp só guarda o que sairia. Roda dentro de `contratos-da-loja/contratos-da-loja-pg.spec.ts`, no banco já montado de lá.

interface Dita { para: string; texto: string }
const as = (dia: string, hora = '09:05'): Date => new Date(`${dia}T${hora}:00-03:00`);

export function provaDosAvisosDosContratos(url: () => string): void {
  describe('os avisos dos contratos no Mister', () => {
    let l: LojaDosContratos;
    let avisos: MisterAvisosService;
    let config: MisterAvisosConfigService;
    let paraAvisar: ContratosParaAvisarService;
    let falam: ReadonlySet<string>;
    const ditas: Dita[] = [];
    const de: Record<string, string> = {};
    const numero: any = {
      semJanela: async () => false,
      ler: async () => ({ ligado: true, provedor: 'oficial' }),
      enviar: async (para: string, m: { texto: string }) => void ditas.push({ para, texto: m.texto }),
      enviarModelo: async (para: string, _modelo: unknown, partes: string[]) => void ditas.push({ para, texto: partes.join(' · ') }),
    };
    const entrada: any = { registrarBotao: () => undefined, registrarDocumento: () => undefined, registrarMidia: () => undefined, registrarToque: () => undefined, misterParado: async () => false };

    beforeAll(async () => {
      l = await abrirOsContratos(url());
      config = new MisterAvisosConfigService(l.db, l.auditoria);
      /** Só os contratos e os papéis na volta, na ordem da volta de verdade: as outras fontes têm as specs delas. */
      class SoOsContratos extends MisterAvisosService {
        override async situacoes(soEmpresas?: string[], agora: Date = new Date()): ReturnType<MisterAvisosService['situacoes']> {
          const so = (col: string) => (soEmpresas?.length ? sql`and ${sql.raw(col)} in (${sql.join(soEmpresas.map((e) => sql`${e}::uuid`), sql`, `)})` : sql``);
          const d = await situacoesDosContratosNaVolta(l.db, paraAvisar, (t, tipo) => (this as any).comOAvisoLigado(t, tipo), soEmpresas, agora);
          falam = d.falam;
          return [...d.situacoes, ...semOsDoContrato(await (this as any).vencimentosNasSituacoes(so, agora), d.falam)];
        }
      }
      avisos = new (SoOsContratos as any)(l.db, config, numero, { ativo: async () => true }, undefined, undefined, entrada);
    });
    beforeEach(async () => {
      ditas.length = 0;
      await l.ligarOMister();
      for (const u of [l.paulo, l.marina, l.vizinha]) await l.noWhatsapp(u);
      for (const [u, nome] of [[l.sergio, 'Sérgio'], [l.paulo, 'Paulo'], [l.marina, 'Marina'], [l.vizinha, 'vizinha']] as const)
        de[(await l.q(`update mister_vinculo set ultima_entrada_em = '2029-12-31' where colaborador_id = $1 returning telefone`, [u.colaboradorId]))[0].telefone] = nome;
      // Outra memória a cada caso: a de um processo novo.
      paraAvisar = new ContratosParaAvisarService(l.db, l.leitor, l.contratos);
    });
    afterEach(async () => {
      jest.restoreAllMocks();
      await l.desligarOMister();
      await l.q(`delete from mister_vinculo where tenant_id = $1`, [l.OUTRA]);
      await l.limpar();
      jest.setSystemTime(as('2027-01-29', '10:00'));
    });
    afterAll(() => l?.fechar());

    const volta = async (agora: Date): Promise<string[]> => {
      jest.setSystemTime(agora);
      const de0 = ditas.length;
      await avisos.volta([l.T, l.OUTRA], agora);
      return ditas.slice(de0).map((d) => `${de[d.para]}: ${d.texto.replace(/\u00a0/g, ' ')}`);
    };
    const gravados = (): Promise<any[]> => l.q(`select tipo, chave, situacao, unidade_id as loja from mister_aviso where tenant_id = $1 order by aberto_em, chave`, [l.T]);
    const regra = (tipo: string, ligado: boolean): Promise<unknown> =>
      config.salvar(l.sergio, { regras: [{ tipo, ligado, destinos: tipo === 'contrato_data' ? ['presidente', 'gerente'] : ['presidente'], escalaMin: null, escalaPara: [], parametro: null }] } as any);

    it('a internet perto do fim: o presidente e o gerente da loja, uma vez, sem valor; a gerente da outra loja e a outra empresa, nada', async () => {
      const { id } = await l.internet({ acabaEm: '2027-02-27' });
      // Fora do horário, espera.
      expect(await volta(as('2027-01-29', '08:30'))).toEqual([]);
      const saiu = await volta(as('2027-01-29'));
      expect(saiu.map((t) => t.split(':')[0]).sort()).toEqual(['Paulo', 'Sérgio']);
      for (const t of saiu) {
        expect(t).toContain('Internet da Loja Norte: a fidelidade acaba no sábado, 27/02');
        expect(t).not.toContain('R$');
      }
      expect([await volta(as('2027-01-29', '09:10')), await volta(as('2027-02-10'))]).toEqual([[], []]);
      expect(await gravados()).toEqual([{ tipo: 'contrato_data', chave: `${id}:servico:2027-02-27:primeiro`, situacao: 'aberto', loja: l.NORTE }]);
      // A última semana é outro aviso, e o de antes fecha calado.
      expect(await volta(as('2027-02-20'))).toHaveLength(2);
      expect((await gravados()).map((a) => [a.chave.split(':').pop(), a.situacao])).toEqual([['primeiro', 'resolvido'], ['perto', 'aberto']]);
      // Encerrado na tela, fecha na volta seguinte, sem mensagem.
      await l.rota('encerrar', l.sergio, { id, body: { versao: (await l.linhaDe(id)).versao } });
      expect(await volta(as('2027-02-20', '09:10'))).toEqual([]);
      expect((await gravados()).map((a) => a.situacao)).toEqual(['resolvido', 'resolvido']);
    });

    it('o aluguel e o seguro só ao presidente; o vencido e o boleto do reajuste também', async () => {
      await l.aluguel({ acabaEm: '2027-01-27' });
      await l.guardar({ tipo: 'seguro', nome: 'Seguro da Loja Norte', comQuem: 'Seguradora Exemplo', acabaEm: '2027-02-15', incendioCentavos: 8_000_000 });
      const saiu = await volta(as('2027-01-29'));
      expect(saiu.every((t) => t.startsWith('Sérgio: '))).toBe(true);
      expect((await gravados()).map((a) => a.tipo).sort()).toEqual(['aluguel_prazo', 'contrato_data', 'contrato_data']);
      expect(saiu.join('\n')).toMatch(/Aluguel da Loja Norte: venceu/);
      expect(saiu.join('\n')).toContain('Aluguel da Loja Norte: confira o boleto de janeiro');
      // O seguro usa o tipo que vai também ao gerente, e o gerente da loja está no Mister: quem segura é a conferência da entrega.
      expect(saiu.join('\n')).toContain('Seguro da Loja Norte');
    });

    it('o papel com a data conferida fala por aqui, uma vez só; o que ninguém conferiu continua com o aviso de Vencimentos', async () => {
      const papel = await l.peloLeitor(ALUGUEL);
      const duvida = await l.peloLeitor(ALUGUEL_EM_DUVIDA, { loja: l.NORTE });
      const seguro = await l.peloLeitor(SEGURO);
      const hoje = as('2027-01-29');
      await volta(hoje);
      expect([falam.has(papel.id), falam.has(duvida.id)]).toEqual([true, false]);
      const L = await gravados();
      expect(L.filter((a) => a.chave.startsWith(`papel:${papel.id}`))).toEqual([]);
      const doContrato = L.filter((a) => a.tipo === 'aluguel_prazo');
      expect(doContrato.map((a) => a.chave.split(':')[0])).toEqual(doContrato.length ? [papel.id] : []);
      expect(L.filter((a) => a.chave.startsWith(`papel:${seguro.id}`) && !a.chave.includes(':parcela:'))).toEqual([]);
      // Com o aviso daqui desligado, o do papel volta: ninguém fica sem a data.
      await regra('aluguel_prazo', false);
      await volta(as('2027-01-29', '09:20'));
      expect(falam.has(papel.id)).toBe(false);
      // Com a chave da peça desligada, também.
      await regra('aluguel_prazo', true);
      await l.desligada(async () => {
        await volta(as('2027-01-29', '09:30'));
        expect([falam.size, (await gravados()).filter((a) => a.situacao === 'aberto' && ['aluguel_prazo', 'contrato_data'].includes(a.tipo))]).toEqual([0, []]);
        expect((await config.daTela(l.T)).avisos.filter((a) => ['aluguel_prazo', 'contrato_data'].includes(a.tipo))).toEqual([]);
      });
      expect((await config.daTela(l.T)).avisos.filter((a) => ['aluguel_prazo', 'contrato_data'].includes(a.tipo))).toHaveLength(2);
    });

    it('a data corrigida na tela vale na volta seguinte: a mensagem velha não sai', async () => {
      const { id } = await l.internet({ acabaEm: '2027-02-27' });
      expect(await volta(as('2027-01-29', '05:00'))).toEqual([]);
      await l.rota('data', l.sergio, { id, body: { qual: 'fim', dia: '2027-12-20', versao: (await l.linhaDe(id)).versao } });
      expect([await volta(as('2027-01-29')), await gravados()]).toEqual([[], []]);
    });

    it('a leitura que falha não abre nem fecha nada, e o log não leva o que veio do banco; lida de novo, segue', async () => {
      await l.internet({ acabaEm: '2027-02-27' });
      await volta(as('2027-01-29'));
      const antes = await gravados();
      const avisou: string[] = [];
      jest.spyOn(Logger.prototype, 'warn').mockImplementation((x: any) => void avisou.push(String(x)));
      jest.spyOn(l.contratos, 'juntar').mockRejectedValue(new Error('caiu a conexão'));
      // Passadas seis horas, a leitura de antes não vale mais.
      expect(await volta(as('2027-01-29', '16:00'))).toEqual([]);
      expect(await gravados()).toEqual(antes);
      expect(avisou.filter((x) => x.includes('contratos'))).toEqual(['Avisos: não deu para ler os contratos de uma empresa: caiu a conexão']);
      jest.restoreAllMocks();
      expect(await volta(as('2027-01-29', '16:11'))).toEqual([]);
      expect(await gravados()).toEqual(antes);
    });

    it('cada empresa lê só o que é dela', async () => {
      await l.internet({ acabaEm: '2027-02-27' });
      const agora = as('2027-01-29');
      const lido = await paraAvisar.ler([l.T, l.OUTRA, randomUUID()], agora);
      expect(lido!.empresas.map((e) => [e.tenantId, e.avisos.length])).toEqual([[l.T, 1]]);
      expect((await paraAvisar.ler([l.OUTRA], agora))!.empresas).toEqual([]);
      expect(await l.desligada(() => paraAvisar.ler([l.T], agora))).toBeNull();
    });
  });
}
