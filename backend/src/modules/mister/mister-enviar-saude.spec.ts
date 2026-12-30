// O "ENVIAR 12" DO EXAME NA CLÍNICA (fase SS4). A mesma frase serve às compras e à conferência fiscal: aqui, a quem a entrada pergunta primeiro, a que mensagem
// a frase responde e o que a pessoa vê antes e depois dela. A gravação, com o banco, está em `mister-saude-pg.spec.ts`.
import { Logger } from '@nestjs/common';
import { decididaPorQuemPediu, MisterEntradaService } from './mister-entrada.service';
import { oUltimoPedido } from './mister-compras';
import { fuiEuQuePedi as foiAManutencao } from './mister-orcamentos';
import {
  ehDoExame, esperaAFraseDoExame, exameMostrado, fuiEuQuePedi, mensagemDoExame, oExameDito, prontaParaIr, PROCEDIMENTO_DO_EXAME, propostaDoExame, TEXTOS_DO_EXAME,
} from './mister-saude-clinica';
import { MisterSaudeClinicaService } from './mister-saude-clinica.service';

type Entrada = Pick<MisterEntradaService, 'registrarEnviar'> & { enviou(texto: string, quem: unknown): Promise<boolean> };
const QUEM = { telefone: '552155550100', vinculos: [], wamid: null };

describe('o "enviar" digitado, entre a saúde e as compras', () => {
  const nova = (): Entrada => new (MisterEntradaService as any)();
  /** Quem respondeu, na ordem em que a entrada perguntou. */
  const com = (e: Entrada, saude: boolean | Error, compras: boolean | Error): string[] => {
    const perguntou: string[] = [];
    const dono = (nome: string, r: boolean | Error) => (): Promise<boolean> => (perguntou.push(nome), r instanceof Error ? Promise.reject(r) : Promise.resolve(r));
    // Registradas ao contrário: a ordem é da entrada, e não de quem sobe primeiro.
    e.registrarEnviar('compras', dono('compras', compras));
    e.registrarEnviar('saude', dono('saúde', saude));
    return perguntou;
  };

  it('a saúde responde primeiro; o que não é dela vai às compras, e o que não é de ninguém segue como pergunta', async () => {
    const casos: Array<[boolean, boolean, boolean, string[]]> = [
      [true, true, true, ['saúde']],
      [false, true, true, ['saúde', 'compras']],
      [false, false, false, ['saúde', 'compras']],
    ];
    for (const [saude, compras, tratou, quais] of casos) {
      const e = nova();
      const perguntou = com(e, saude, compras);
      expect([await e.enviou('enviar 12', QUEM), perguntou]).toEqual([tratou, quais]);
    }
  });

  it('o pedido à clínica chega à entrada como a saúde, e a ferramenta dele fica registrada', async () => {
    const e = nova();
    const perguntou = com(e, false, true);
    const registrarExameNaClinica = jest.fn();
    const clinica: MisterSaudeClinicaService = new (MisterSaudeClinicaService as any)(undefined, { registrarExameNaClinica }, undefined, undefined, undefined, undefined, e);
    const enviar = jest.spyOn(clinica, 'enviar').mockResolvedValue(true);
    clinica.onModuleInit();
    expect([await e.enviou('enviar 12', QUEM), perguntou]).toEqual([true, []]);
    expect(enviar).toHaveBeenCalledWith('enviar 12', QUEM);
    expect(registrarExameNaClinica).toHaveBeenCalledTimes(1);
  });

  it('a frase que não está sozinha não chega a ninguém, e sem dono nenhum ela é conversa', async () => {
    const e = nova();
    expect(await e.enviou('enviar 12', QUEM)).toBe(false);
    const perguntou = com(e, true, true);
    for (const texto of ['pode enviar 12', 'enviar 12 agora', 'enviar', '12']) expect([texto, await e.enviou(texto, QUEM)]).toEqual([texto, false]);
    expect(perguntou).toEqual([]);
  });

  it('a que falhou não segura a outra, e o registro não leva a mensagem do banco', async () => {
    const erro = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    try {
      const e = nova();
      const perguntou = com(e, Object.assign(new Error('Failed query: select nome from colaborador'), { code: '57014' }), true);
      expect([await e.enviou('enviar 12', QUEM), perguntou]).toEqual([true, ['saúde', 'compras']]);
      expect(erro.mock.calls.map(([m]) => String(m))).toEqual([expect.stringContaining('57014')]);
      expect(JSON.stringify(erro.mock.calls)).not.toContain('colaborador');
    } finally {
      erro.mockRestore();
    }
  });

  it('só quem pediu decide, e o "Autorizar" não manda', () => {
    expect([decididaPorQuemPediu(PROCEDIMENTO_DO_EXAME), ehDoExame(PROCEDIMENTO_DO_EXAME), ehDoExame('compra_mandar')]).toEqual([true, true, false]);
    expect(TEXTOS_DO_EXAME.digite('enviar 12')).toContain('digite "enviar 12"');
  });
});

// ─── A mensagem ──────────────────────────────────────────────────────────────

const PEDIDO = { pessoas: ['p1', 'p2'], dia: '2027-02-23', numero: 12, versao: 'v1' };
const exame = (porOnde: 'whatsapp' | 'email' = 'whatsapp') =>
  ({
    pedido: PEDIDO,
    quem: ['Nilo Prado', 'Dora Lima'],
    tela: {
      numero: 12, versao: 'v1', clinica: { nome: 'Clínica do Trabalho Centro', porOnde }, falta: null, de: '2027-02-15', ate: '2027-03-10', dia: '2027-02-23', confirma: 'enviar 12',
      dica: 'Terça de manhã é o horário mais calmo da loja.', mensagem: 'Olá. Aqui é da Loja Centro.\n\nPrecisamos marcar o exame de Nilo Prado (Entregador de moto) e Dora Lima (Limpeza).',
    },
  }) as Parameters<typeof exameMostrado>[0];
const NOMES = /Nilo|Dora/;

describe('a mensagem à clínica, antes da frase', () => {
  it('a pessoa vê o texto inteiro e a frase; na memória da conversa, nenhum nome', () => {
    const { texto, memoria, chave } = mensagemDoExame(exame(), 2, null);
    expect(texto).toBe(
      [
        '*Exame na clínica: mensagem 12*', 'Vai para Clínica do Trabalho Centro, pelo WhatsApp:', 'Olá. Aqui é da Loja Centro.',
        'Precisamos marcar o exame de Nilo Prado (Entregador de moto) e Dora Lima (Limpeza).', 'Terça de manhã é o horário mais calmo da loja.',
        'Para mandar, digite *enviar 12*. Respondo com o botão que abre o seu WhatsApp já com este texto, e você aperta enviar.',
      ].join('\n\n'),
    );
    expect(memoria).toBe('Mostrei a mensagem 12 à clínica, para marcar o exame de 2 pessoas. Ainda não foi. Para mandar, a pessoa digita "enviar 12".');
    expect([memoria, chave]).toEqual([expect.not.stringMatching(NOMES), 'exame-na-clinica']);
    // Por e-mail, e mostrada de novo.
    const denovo = mensagemDoExame(exame('email'), 1, TEXTOS_DO_EXAME.mudou);
    expect(denovo.texto).toMatch(/^Mudou desde que eu mostrei\. Confira como está agora:\n\n\*Exame na clínica/);
    expect([denovo.texto, denovo.memoria]).toEqual([expect.stringContaining('do seu e-mail'), expect.stringContaining('o exame de 1 pessoa.')]);
  });

  it('a IA sabe de quem é e para quando, e não recebe o texto nem a frase de mandar', () => {
    const dados = exameMostrado(exame());
    expect(dados).toMatchObject({ mostrada: true, numero: 12, exameDe: ['Nilo Prado', 'Dora Lima'], paraODia: 'terça, 23/02', siga: expect.stringContaining('não diga que mandou') });
    expect(JSON.stringify(dados)).not.toMatch(/enviar 12|Aqui é da Loja/);
  });

  it('o que fica guardado é o que ela confirma, sem os nomes; no cartão de "Para você", a frase', () => {
    const guardada = propostaDoExame({ colaboradorId: 'c1', nivel: 'gerente' }, 'loja1', exame());
    expect(guardada).toEqual({
      colaboradorId: 'c1', nivel: 'gerente', loja: 'loja1', numero: 12, frase: 'enviar 12', pedido: PEDIDO, resumo: 'Pedir à clínica o exame de 2 pessoas, para terça, 23/02. É a mensagem 12.',
    });
    expect(esperaAFraseDoExame(guardada)).toBe(`${guardada.resumo}\nPara mandar o pedido de exame à clínica, digite "enviar 12" aqui na conversa.`);
    expect(esperaAFraseDoExame(null)).toContain('Pedir o exame à clínica.');
  });

  it('de quem é, como a IA mandou: a lista, um nome só ou nenhum', () => {
    expect([oExameDito({ examesDeQuem: ['Nilo', '', ' Dora '], diaDoExame: '2027-02-24' }), oExameDito({ examesDeQuem: 'Nilo' }), oExameDito({})]).toEqual([[['Nilo', 'Dora'], '2027-02-24'], [['Nilo'], ''], [[], '']]);
  });
});

describe('a que mensagem a frase responde', () => {
  const MINHA = mensagemDoExame(exame(), 2, null);
  const DAS_COMPRAS = 'Rascunho 12: o pedido à Distribuidora Gelada. Para mandar, digite "enviar 12".';
  const DO_FISCAL = 'São 12 produtos com o código que o contador confirmou. Para corrigir, digite "enviar 12".';
  const DA_MANUTENCAO = 'Mostrei a mensagem 12: o pedido de orçamento à Refrigeração Polar. Para mandar, digite "enviar 12".';

  it('à última que pediu este "enviar": a da clínica diz que é um exame, e a das compras, de que rascunho é', () => {
    for (const minha of [MINHA.texto, MINHA.memoria, TEXTOS_DO_EXAME.digite('enviar 12'), esperaAFraseDoExame(propostaDoExame({ colaboradorId: 'c1', nivel: 'gerente' }, null, exame()))]) {
      expect([fuiEuQuePedi([minha, DAS_COMPRAS], 12), oUltimoPedido([minha, DAS_COMPRAS], [12])]).toEqual([true, null]);
      expect([fuiEuQuePedi([DAS_COMPRAS, minha], 12), oUltimoPedido([DAS_COMPRAS, minha], [12])]).toEqual([false, DAS_COMPRAS]);
      // A manutenção decide pela mesma pergunta: a frase nunca é das duas.
      expect([fuiEuQuePedi([minha, DA_MANUTENCAO], 12), foiAManutencao([minha, DA_MANUTENCAO], [12])]).toEqual([true, false]);
      expect([fuiEuQuePedi([DA_MANUTENCAO, minha], 12), foiAManutencao([DA_MANUTENCAO, minha], [12])]).toEqual([false, true]);
    }
    expect([fuiEuQuePedi([DO_FISCAL, MINHA.memoria], 12), fuiEuQuePedi([MINHA.memoria], 13), fuiEuQuePedi([], 12)]).toEqual([false, false, false]);
    // O que veio depois e não pediu a frase não muda de quem ela é.
    expect(fuiEuQuePedi(['Hoje são 87 vendas.', MINHA.memoria], 12)).toBe(true);
  });
});

describe('depois da frase', () => {
  const feito = 'Mensagem 12 pronta. Falta você apertar enviar no WhatsApp.';
  it('o WhatsApp da clínica abre por um botão; o endereço comprido vai escrito; o e-mail, com o endereço e o assunto', () => {
    expect(prontaParaIr({ feito, abrir: 'https://wa.me/552155550199?text=Oi' }, 12)).toEqual({ texto: feito, link: { titulo: 'Abrir o WhatsApp', url: 'https://wa.me/552155550199?text=Oi' } });
    const comprido = `https://wa.me/552155550199?text=${'a'.repeat(2100)}`;
    expect(prontaParaIr({ feito, abrir: comprido }, 12)).toEqual({ texto: `${feito}\n\n${comprido}` });
    expect(prontaParaIr({ feito, abrir: 'mailto:agenda@clinica.exemplo?subject=Exame%20de%20dois&body=Oi' }, 12)).toEqual({
      texto: 'Mensagem 12 pronta. Falta você mandar do seu e-mail: copie o texto que eu mostrei e mande para agenda@clinica.exemplo, com o assunto "Exame de dois".',
    });
  });

  it('nenhuma frase diz que o Regem mandou, e as que recusam dizem que nada foi', () => {
    const { mudou, confira, digite, naoAchei, semAcesso, desligado, emAndamento, falhou } = TEXTOS_DO_EXAME;
    for (const t of [mudou, confira, digite('enviar 12'), emAndamento]) expect(t).not.toMatch(/\b(?:mandei|enviei|mandado|enviado)\b/i);
    for (const t of [naoAchei, semAcesso, desligado, falhou]) expect(t).toContain('Nada foi mandado');
  });
});
