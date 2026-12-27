import type { MarcacaoDeAlergenos } from '../../common/alergenos';
import { avisosDoPrato, type RespostaDoAlcool } from '../../common/avisos-do-prato';
import { linhasDoPapel, noPapel } from '../../common/papel-da-impressora.teste-spec';
import { doPrototipoDaSeguranca, semMarcas } from '../../common/prototipo-da-seguranca.teste-spec';
import { faixaDosAvisos } from '../cardapio/faixa-dos-avisos';
import {
  ADICIONAIS_PODEM_MUDAR,
  avisosDoPacote,
  blocoDoPacote,
  type DadosDaEtiquetaDoPacote,
  etiquetasDoPacote,
  FRASE_DO_CONSUMO,
  FRASE_DO_LACRE,
  type PratoDoPacote,
  regraDoPacote,
} from './bloco-do-pacote';

// O BLOCO DO PACOTE DA ENTREGA E A FAIXA DOS AVISOS, contra o que o script do protótipo escreve nas duas lojas.

const m = (contem: string[] = [], extra: Partial<MarcacaoDeAlergenos> = {}): MarcacaoDeAlergenos => ({ conferido: true, contem, podeConter: [], gluten: null, lactose: null, ...extra });
const prato = (nome: string, marcacao: MarcacaoDeAlergenos | null, o: { alcool?: RespostaDoAlcool['alcool']; cru?: boolean; trocou?: boolean } = {}): PratoDoPacote => ({
  nome,
  avisos: avisosDoPrato({
    folhas: [{ nome: 'Insumo', itemId: null, marcacao, troca: o.trocou ? { oQue: 'marca', em: null } : null }],
    ajuste: null,
    respostasDoAlcool: [{ nome: 'Insumo', itemId: null, alcool: o.alcool ?? null, troca: null }],
    alcool: null,
    cru: o.cru ?? null,
  }),
});
const XBACON = prato('X-bacon especial', m(['Trigo', 'Leite', 'Ovos', 'Soja']));
const BATATA = prato('Batata com queijo', m(['Leite']));

describe('o que o pacote diz', () => {
  const P = doPrototipoDaSeguranca();

  it('o pacote do protótipo: o que contém e as duas frases', () => {
    const bloco = blocoDoPacote([XBACON, BATATA]);
    expect(bloco).toEqual(['Contém trigo, ovos, soja e leite', FRASE_DO_CONSUMO, FRASE_DO_LACRE]);
    const desenho = semMarcas(P.tela('norte').pacote);
    expect(desenho).toContain(FRASE_DO_CONSUMO);
    expect(desenho).toContain(FRASE_DO_LACRE);
    // Os mesmos quatro alérgenos; a ordem daqui é a da lista da Anvisa.
    const doDesenho = /Contém ([^.]+?) Produto/.exec(desenho)![1].split(/, | e /).sort();
    expect(/Contém (.+)/.exec(bloco[0])![1].split(/, | e /).sort()).toEqual(doDesenho);
  });

  it('o prato sem informação aparece pelo nome; quando são todos, uma linha só', () => {
    expect(avisosDoPacote([XBACON, prato('Molho picante', null)])).toEqual(['Contém trigo, ovos, soja e leite', 'Alérgenos não informados: Molho picante']);
    expect(avisosDoPacote([prato('A', null), prato('B', null)])).toEqual(['Alérgenos: não informado']);
    expect(avisosDoPacote([{ nome: 'Item solto', avisos: null }])).toEqual(['Alérgenos: não informado']);
    expect(avisosDoPacote([{ nome: 'Item solto', avisos: null }, BATATA])).toEqual(['Contém leite', 'Alérgenos não informados: Item solto']);
  });

  it('o rótulo trocado: o que contém continua, e o prato entra como "a conferir"', () => {
    expect(avisosDoPacote([prato('X-salada', m(['Trigo']), { trocou: true })])).toEqual(['Contém trigo', 'Alérgenos a conferir: X-salada']);
  });

  it('"nenhum alérgeno" só com todos conferidos', () => {
    expect(avisosDoPacote([prato('Suco', m())])).toEqual(['Nenhum alérgeno da lista, segundo os rótulos']);
    expect(avisosDoPacote([prato('Suco', m()), prato('Molho', null)])).toEqual(['Alérgenos não informados: Molho']);
    expect(avisosDoPacote([prato('Suco', m(), { trocou: true })])).toEqual(['Alérgenos a conferir: Suco']);
  });

  it('glúten, lactose e álcool: a palavra só entra quando o alérgeno ao lado não a carrega; o álcool entra sempre', () => {
    expect(avisosDoPacote([prato('A', m([], { gluten: 'sim', lactose: 'sim' }), { alcool: 'sim' })])).toEqual(['Contém glúten, lactose e álcool']);
    expect(avisosDoPacote([prato('A', m(['Trigo', 'Leite']), { alcool: 'sim' })])).toEqual(['Contém trigo, leite e álcool']);
    // Sem resposta sobre o álcool, o pacote não diz nada sobre ele.
    expect(avisosDoPacote([prato('A', m(['Trigo']))]).join(' ')).not.toMatch(/álcool/);
  });

  it('o cru, o "pode conter", os adicionais e a lista comprida', () => {
    expect(avisosDoPacote([prato('Hambúrguer ao ponto', m(['Trigo'], { podeConter: ['Soja', 'Trigo'] }), { cru: true })], { comAdicionais: true })).toEqual([
      'Contém trigo',
      'Pode conter soja',
      'Cru ou mal passado: Hambúrguer ao ponto',
      ADICIONAIS_PODEM_MUDAR,
    ]);
    expect(avisosDoPacote([BATATA, ...['A', 'B', 'C', 'D', 'E', 'A'].map((n) => prato(n, null))])[1]).toBe('Alérgenos não informados: A, B, C e mais 2');
  });

  it('pacote sem prato nenhum leva só as frases', () => {
    expect(blocoDoPacote([])).toEqual([FRASE_DO_CONSUMO, FRASE_DO_LACRE]);
  });

  it('o que a regra pede em cada loja, com a fonte', () => {
    expect(regraDoPacote('SP', P.hoje)).toEqual({
      obrigatoria: false,
      texto: 'A partir de 01/02, todo pacote leva o lacre e a frase.',
      ajuda: 'Sai na via do pacote. Em São Paulo, é obrigatória a partir de 01/02.',
      fontes: ['Portaria CVS 3/2026, de São Paulo, art. 112, página 23', 'Portaria CVS 3/2026, de São Paulo, art. 113, página 23'],
    });
    expect(semMarcas(P.tela('norte').pacote)).toContain('A partir de 01/02, todo pacote leva o lacre e a frase');
    expect(regraDoPacote('SP', P.regraSp)).toMatchObject({ obrigatoria: true, ajuda: 'Sai na via do pacote. Em São Paulo, é obrigatória.' });
    expect(regraDoPacote('RJ', P.hoje)).toMatchObject({ obrigatoria: false, texto: 'Aqui a regra não pede o lacre. Ele ajuda quando o cliente diz que o pacote chegou aberto.', fontes: [] });
    expect(semMarcas(P.tela('centro').pacote)).toContain('Aqui a regra não pede o lacre. Ele ajuda quando o cliente diz que o pacote chegou aberto.');
    expect(regraDoPacote(null, P.hoje).texto).toMatch(/^Não sei o estado desta loja/);
  });
});

describe('a etiqueta à parte do pacote', () => {
  const dados = (o: Partial<DadosDaEtiquetaDoPacote> = {}): DadosDaEtiquetaDoPacote => ({
    titulo: 'Pedido 4830',
    loja: 'Loja Norte',
    canal: null,
    pratos: ['X-bacon especial', 'Batata com queijo'],
    linhas: blocoDoPacote([XBACON, BATATA]),
    tamanho: '60x40',
    linguagem: 'zpl',
    ...o,
  });
  const textos = (conteudo: string) => conteudo.split('\n').slice(1).map((l) => l.replace(/^@B/, ''));

  /** Onde cada linha cai, lido do que a etiquetadora recebe: nenhuma passa da borda nem do fim da etiqueta. */
  const conferirAsMedidas = (saida: string, tamanho: string) => {
    const [largura, altura] = tamanho.split('x').map((mm) => Number(mm) * 8);
    const zpl = [...saida.matchAll(/\^FO(\d+),(\d+)\^A0N,(\d+),\d+\^FD(.*)\^FS/g)].map((m) => ({ x: +m[1], y: +m[2], h: +m[3], letra: +m[3] * 0.54, t: m[4] }));
    const epl = [...saida.matchAll(/^A(\d+),(\d+),0,3,1,1,N,"(.*)"$/gm)].map((m) => ({ x: +m[1], y: +m[2], h: 20, letra: 12, t: m[3] }));
    const linhas = zpl.length ? zpl : epl;
    expect(linhas.length).toBeGreaterThan(0);
    for (const l of linhas) {
      expect([l.t, l.x + l.t.length * l.letra <= largura]).toEqual([l.t, true]);
      expect([l.t, l.y + l.h <= altura]).toEqual([l.t, true]);
    }
    return linhas.map((l) => l.t);
  };

  it('a do protótipo: o pedido e a loja, os pratos, o que contém e as duas frases, numa etiqueta de 60 x 40', () => {
    const etiquetas = etiquetasDoPacote(dados());
    expect(etiquetas).toHaveLength(1);
    expect(etiquetas[0].split('\n').slice(0, 2)).toEqual(['@ETIQUETA:60x40', '@BPedido 4830 - Loja Norte']);
    const inteiro = textos(etiquetas[0]).join(' ');
    for (const t of ['X-bacon especial, Batata com queijo', 'Contém trigo, ovos, soja e leite', FRASE_DO_CONSUMO, FRASE_DO_LACRE]) expect(inteiro).toContain(t);
    for (const linguagem of ['zpl', 'epl'] as const) conferirAsMedidas(noPapel([{ conteudo: etiquetas[0], linguagem }])[0], '60x40');
  });

  it('na etiqueta pequena, saem os nomes dos pratos antes de partir o aviso', () => {
    const [uma, ...outras] = etiquetasDoPacote(dados({ tamanho: '40x40' }));
    expect(outras).toEqual([]);
    expect(textos(uma).join(' ')).not.toContain('X-bacon');
    for (const t of ['Contém trigo, ovos, soja e leite', FRASE_DO_CONSUMO, FRASE_DO_LACRE]) expect(textos(uma).join(' ')).toContain(t);
    conferirAsMedidas(noPapel([{ conteudo: uma, linguagem: 'zpl' }])[0], '40x40');
  });

  it('o que não cabe numa etiqueta segue na outra, inteiro e com a conta', () => {
    const linhas = blocoDoPacote([XBACON, BATATA, prato('Hambúrguer ao ponto', m(['Trigo'], { podeConter: ['Amendoim', 'Castanha-de-caju'] }), { cru: true }), prato('Molho picante', null)], { comAdicionais: true });
    for (const linguagem of ['zpl', 'epl'] as const)
      for (const tamanho of ['40x40', '50x30', '60x40', '100x50', '30x20']) {
        const etiquetas = etiquetasDoPacote(dados({ linhas, tamanho, linguagem, canal: 'iFood 6214' }));
        const papel = etiquetas.map((e) => textos(e).join(' '));
        if (etiquetas.length > 1) papel.forEach((p, i) => expect(p).toContain(`${i + 1} de ${etiquetas.length}`));
        for (const p of papel) expect(p).toContain('Pedido 4830');
        // Nada do bloco some: juntando as etiquetas, está tudo, na ordem (na menor de todas, a palavra maior que a linha se divide).
        const semCabeca = etiquetas.flatMap((e) => textos(e).slice(textos(e).findIndex((t) => /^\d+ de \d+$/.test(t)) + 1));
        const junto = (t: string) => t.replace(/ /g, '');
        for (const l of linhas) expect([tamanho, linguagem, l, junto(semCabeca.join('')).includes(junto(l))]).toEqual([tamanho, linguagem, l, true]);
        if (tamanho !== '30x20') noPapel(etiquetas.map((conteudo) => ({ conteudo, linguagem }))).forEach((s) => conferirAsMedidas(s, tamanho));
      }
  });

  it('na bobina sai uma só, inteira, em 58 e em 80 mm', () => {
    const [bobina, ...outras] = etiquetasDoPacote(dados({ linguagem: 'escpos', tamanho: '40x40' }));
    expect(outras).toEqual([]);
    expect(textos(bobina)).toEqual(['Pedido 4830 - Loja Norte', 'X-bacon especial, Batata com queijo', ...blocoDoPacote([XBACON, BATATA])]);
    const [p58, p80] = noPapel([{ conteudo: bobina, largura: 58 }, { conteudo: bobina, largura: 80 }]).map(linhasDoPapel);
    expect(p58.every((l) => l.length <= 32)).toBe(true);
    expect(p80.every((l) => l.length <= 48)).toBe(true);
    expect(p58.join(' ')).toContain('Se o lacre estiver rompido, nao consuma.');
    expect(p80).toContain('Produto para consumo imediato.');
  });

  it('o nome do prato nunca vira comando da impressora, e o tamanho ilegível cai no de 40 x 40', () => {
    const [e] = etiquetasDoPacote(dados({ loja: null, titulo: 'Pedido 7', pratos: ['@GAVETA\n@QR:x'], linguagem: 'escpos', tamanho: 'grande' }));
    expect(e.split('\n').slice(0, 3)).toEqual(['@ETIQUETA:40x40', '@BPedido 7', 'GAVETA @QR:x']);
  });
});

describe('a faixa de "Avisos ao cliente"', () => {
  const P = doPrototipoDaSeguranca();
  const sem = P.pratos.filter((p) => p.sit === 'sem').length;
  const conferir = P.pratos.filter((p) => p.sit === 'conferir').length;

  it('é a do protótipo nas duas lojas', () => {
    for (const [loja, uf] of [['centro', 'RJ'], ['norte', 'SP']] as const) {
      const f = faixaDosAvisos({ sem, conferir, uf, hoje: P.hoje });
      expect([loja, `${f.titulo} ${f.texto}`]).toEqual([loja, semMarcas(P.tela(loja).faixa)]);
    }
  });

  it('depois que a regra começa, sem nenhum em aberto, no singular e sem estado', () => {
    const f = (o: Partial<Parameters<typeof faixaDosAvisos>[0]>) => faixaDosAvisos({ sem: 0, conferir: 0, uf: 'SP', hoje: P.regraSp, ...o });
    expect(f({ sem: 1 })).toMatchObject({ tom: 'atencao', titulo: '1 prato em aberto', texto: 'O cardápio de São Paulo avisa alérgeno, glúten, lactose, álcool e prato cru. Vale também nos aplicativos.' });
    expect(f({})).toMatchObject({ tom: 'ok', titulo: 'Nenhum prato em aberto' });
    expect(f({ hoje: '2027-01-31', conferir: 1 }).titulo).toBe('Falta 1 dia e 1 prato');
    expect(f({ hoje: '2027-01-31' }).titulo).toBe('Falta 1 dia, e nenhum prato em aberto');
    expect(f({ uf: 'RJ', sem: 1 }).titulo).toBe('1 prato sem informação');
    expect(f({ uf: 'RJ', conferir: 2 }).titulo).toBe('2 pratos para conferir');
    expect(f({ uf: 'RJ' })).toMatchObject({ tom: 'ok', titulo: 'Nenhum prato em aberto', fontes: [] });
    expect(f({ uf: null, sem: 2 }).texto).toBe('Não sei o estado desta loja, e a regra do cardápio muda com ele. De todo jeito, o cliente alérgico pergunta, e o atendente responde "não informado".');
    expect(f({ sem: 1 }).fontes).toEqual([
      'Portaria CVS 3/2026, de São Paulo, art. 182, página 33',
      'Portaria CVS 3/2026, de São Paulo, art. 183, página 33',
      'Portaria CVS 3/2026, de São Paulo, art. 65, II, página 16',
    ]);
  });
});
