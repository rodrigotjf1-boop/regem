import { datasDoPapel } from './contas';
import { campoPronto, type CampoLido, type Partes } from './ficha';
import { ALUGUEL, AUTO, CONVENCAO, HOJE_DO_PROTOTIPO as HOJE, LUZ, PRAGAS, SEGURO, fichaDe, type PapelDeTeste } from './papeis.teste-spec';
import { paraConferir } from './para-conferir';
import { textoParaMandar } from './texto-para-mandar';

// O texto que a pessoa copia para o advogado, o corretor, a empresa do serviço ou a contabilidade: só o que está na ficha, com o
// lugar em que está escrito, e a pergunta. Nenhuma frase diz se a loja tem o direito, se vale a pena nem o que a lei garante.

const campo = (tipo: string, chave: string, partes: Partes): CampoLido =>
  campoPronto(tipo, chave, partes, { pagina: 1, clausula: null, trecho: null, duasVezes: false, origem: 'papel', noArquivo: true })!;
const texto = (tipo: string, campos: CampoLido[], loja = 'Loja Centro') => {
  const datas = datasDoPapel({ tipo, campos, hoje: HOJE });
  return textoParaMandar({ tipo, loja, campos, datas, conferir: paraConferir({ tipo, campos, datas, hoje: HOJE }) });
};
const doPapel = (p: PapelDeTeste, loja?: string) => texto(p.tipo, fichaDe(p), loja);

describe('o texto para mandar', () => {
  it('auto de infração, ao advogado: os fatos, a conta do prazo e a pergunta', () => {
    expect(doPapel(AUTO)).toEqual({
      para: 'advogado',
      titulo: 'Texto para o advogado',
      texto: [
        'Olá. Recebemos na Loja Centro, em 21/12/2026, um auto de infração.',
        'Quem emitiu: Vigilância Sanitária. Número: 0417/2026.',
        'O que ele diz: alimento preparado guardado sem etiqueta de validade, 2 itens.',
        'Multa: R$ 4.200,00. Desconto para pagar: 20%, em até 20 dias, desistindo da defesa.',
        'Prazo da defesa no papel: 15 dias.',
        'Contei até 05/01/2027: 15 dias corridos depois de 21/12/2026.',
        'Pode confirmar o prazo e dizer se vale defender?',
      ].join('\n'),
    });
  });

  it('auto sem o prazo: a pergunta passa a ser o prazo, e nenhuma linha fica pela metade', () => {
    const t = texto('auto_infracao', [campo('auto_infracao', 'num', { numero: '55/2026' })])!.texto;
    expect(t).toBe(['Olá. Recebemos na Loja Centro um auto de infração.', 'Número: 55/2026.', 'Pode dizer qual é o prazo e se vale defender?'].join('\n'));
    expect(texto('auto_infracao', [])!.texto).not.toMatch(/undefined|null|: \.|\n\n/);
  });

  it('contrato do aluguel, ao advogado: a janela da renovação e as cláusulas para ele ver, com a página', () => {
    const t = doPapel(ALUGUEL)!;
    expect(t.para).toBe('advogado');
    expect(t.texto).toContain('Olá. Segue o contrato do aluguel da Loja Centro, que acaba em 30/06/2028.');
    expect(t.texto).toContain('A janela da renovação na Justiça, pela minha conta, vai de 30/06/2027 a 30/12/2027.');
    expect(t.texto).toContain('- Garantias: fiança e caução de 3 aluguéis (página 5).');
    expect(t.texto).toContain('- Renovação: diz que a loja abre mão da renovação na Justiça (página 9).');
    expect(t.texto).toMatch(/Pode confirmar as datas e dizer o que a loja precisa fazer\?$/);
  });

  it('seguro, ao corretor: quando acaba e até quando avisar', () => {
    expect(doPapel(SEGURO)).toMatchObject({ para: 'corretor', titulo: 'Texto para o corretor' });
    expect(doPapel(SEGURO)!.texto).toBe(
      [
        'Olá. O seguro da Loja Centro (Seguradora Exemplo S.A., apólice 1.234.567) acaba em 15/02/2027.',
        'Pode mandar a renovação e mais duas cotações com as mesmas coberturas?',
        'Se a seguradora for mudar alguma condição, me avise até 16/01/2027.',
      ].join('\n'),
    );
  });

  it('comprovante do controle de pragas, à empresa: só quando falta alguma coisa, e diz o que falta', () => {
    expect(doPapel(PRAGAS)).toMatchObject({ para: 'empresa', titulo: 'Pedir a via completa' });
    expect(doPapel(PRAGAS)!.texto).toMatch(/^Olá\. No comprovante do serviço de 10\/12\/2026 na Loja Centro, falta: a validade da licença ambiental da empresa\.\nPodem mandar a via completa\?$/);
    const completo = fichaDe(PRAGAS).map((c) => (c.chave === 'lic' ? campo('pragas', 'lic', { sanitaria: true, sanitariaAte: '2027-09-30', ambiental: true, ambientalAte: '2027-05-31' }) : c));
    expect(texto('pragas', completo)).toBeNull();
  });

  it('convenção coletiva, à contabilidade: se é essa que vale para a equipe', () => {
    expect(doPapel(CONVENCAO)).toMatchObject({ para: 'contabilidade', titulo: 'Texto para a contabilidade' });
    expect(doPapel(CONVENCAO)!.texto).toMatch(/É essa que vale para a equipe da Loja Centro, e para quem entrega\?$/);
  });

  it('a conta de consumo e o papel sem campos próprios não pedem a ajuda de ninguém', () => {
    expect(doPapel(LUZ)).toBeNull();
    expect(texto('alvara_funcionamento', [])).toBeNull();
  });

  it('nenhum texto diz se a loja tem o direito, o que fazer nem fala da lei', () => {
    for (const p of [AUTO, ALUGUEL, SEGURO, PRAGAS, CONVENCAO]) {
      const { texto: t } = doPapel(p)!;
      expect(t).not.toMatch(/\blei\b|tem direito|recomendo|deve pagar|não pague|ilegal|nula/i);
      expect(t).not.toMatch(/undefined|null|\n\n| {2}/);
      expect(t.length).toBeLessThan(900);
    }
  });

  it('a loja com nome próprio, sem "Loja" na frente, sai sem artigo', () => {
    expect(doPapel(AUTO, 'Vila Exemplo')!.texto).toContain('Recebemos em Vila Exemplo, em 21/12/2026');
    expect(doPapel(SEGURO, 'Vila Exemplo')!.texto).toContain('O seguro de Vila Exemplo (');
  });
});
