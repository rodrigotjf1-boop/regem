import { descontoMaximoDaPeca, pecasEmTexto, type Uniforme } from '../uniforme';
import { numerar } from './clausulas-v2';
import { DocumentoMontado, genero, reais, Sexo } from './comum';

// O TERMO DE ENTREGA E RESPONSABILIDADE DO UNIFORME, versão 1 (pedido do dono de 21/12/2026: "pode montar… duas blusas
// personalizadas da loja e uma touca personalizada, que é usada em cima de uma touca descartável; calça preta e tênis é por conta
// do colaborador"; e a pergunta dele do mesmo dia: "podemos pôr um prazo de validade?… casos em que o colaborador rasga, faz mau
// uso"). Vai JUNTO do contrato, no mesmo envelope, e só quando a loja escreveu o uniforme nos Ajustes. O que cada cláusula segue:
//   * de graça quando a loja exige: TST, Precedente Normativo 115; nada de caução ("descontar e devolver depois" põe o risco do
//     negócio em quem trabalha — CLT, art. 2º — e é desconto sem dano — CLT, art. 462);
//   * a ROUPA COMUM da pessoa: exigir peça comum numa cor certa já foi julgado uniforme, com a loja pagando (TST, SDI-1,
//     E-RR-813-50.2013.5.09.0663, 2021: calça, camisa e sapato pretos); há decisão regional ao contrário para "cor comum e usual"
//     (TRT-3, ROT 0010490-69.2020.5.03.0132). Por isso o termo diz que a loja NÃO exige marca, modelo nem compra, e que a peça
//     que ela passar a exigir é ela quem dá;
//   * trocado todo dia e só dentro da loja para quem lida com alimento: Anvisa, RDC 216/2004, item 4.6.3 — e a troca feita por
//     obrigação na loja é tempo de trabalho (CLT, art. 4º, §2º, VIII);
//   * a lavagem comum é de quem usa: CLT, art. 456-A, parágrafo único; o equipamento de proteção é da loja: CLT, art. 166;
//   * o desconto só por culpa combinada antes, ou de propósito: CLT, art. 462, §1º, no máximo o que faltava usar da peça
//     (`descontoMaximoDaPeca`); no acerto, até um mês de remuneração: CLT, art. 477, §5º.
// Quem assina o termo ainda não recebeu nada (o envelope se assina antes do 1º dia): por isso ele não diz "recebi". Cada entrega
// é assinada na FICHA (`ficha`), que o PDF do papel imprime junto e que a gaveta imprime de novo a qualquer hora. NÃO MUDE ESTE
// ARQUIVO: texto novo = `uniforme-v2.ts`.

/** Curto de propósito: `contrato_envelope.versao_texto` junta as versões do envelope e aceita até 40 letras (mig 584). */
export const VERSAO_UNIFORME_V1 = 'unif-v1';

export interface DadosDoUniforme {
  nome: string;
  primeiroNome: string;
  cpf: string;
  sexo: Sexo;
  razaoSocial: string;
  /** Com a máscara, ou ''. */
  cnpj: string;
  loja: string;
  uniforme: Uniforme;
  intermitente: boolean;
  menor18: boolean;
}

export function termoDoUniformeV1(d: DadosDoUniforme): DocumentoMontado {
  const g = genero(d.sexo);
  const u = d.uniforme;
  const [primeira] = u.pecas;
  // O exemplo no meio do prazo, com a primeira peça da loja: 6 meses = perdida no 3º.
  const mes = Math.max(1, Math.ceil(u.prazoMeses / 2));
  const exemplo = descontoMaximoDaPeca(primeira.valorCentavos, u.prazoMeses, mes);
  return {
    codigo: 'uniforme',
    versao: VERSAO_UNIFORME_V1,
    titulo: 'Termo de entrega e responsabilidade do uniforme',
    abertura:
      `A ${d.razaoSocial}${d.cnpj ? `, CNPJ ${d.cnpj}` : ''}, loja ${d.loja}, e ${d.nome}, CPF ${d.cpf}, combinam como o uniforme é ` +
      'entregue, usado, trocado e devolvido:',
    clausulas: numerar([
      {
        titulo: 'Peças da loja',
        texto:
          `O uniforme, com a quantidade e o valor de cada peça: ${pecasEmTexto(u, reais)}. As peças são da loja, que as entrega de ` +
          'graça: nada é cobrado nem fica como depósito na entrega (TST, Precedente Normativo 115). O valor é o que a loja paga por ' +
          'uma peça nova e só serve para a conta da cláusula "Conta do desconto".',
      },
      {
        titulo: 'Ficha de entregas',
        texto:
          'A cada entrega, troca ou devolução, a loja anota na ficha a data, a peça, o tamanho e a quantidade, e ' +
          `${d.primeiroNome} assina a linha. Só responde pelas peças que assinou.`,
      },
      {
        titulo: 'O que a loja também dá',
        texto:
          `${u.descartaveis ? `A cada turno, de graça e sem precisar devolver: ${u.descartaveis}. ` : ''}` +
          'O equipamento de proteção que o trabalho pedir, como calçado de segurança ou luva térmica, também é dado pela loja, de ' +
          'graça (CLT, art. 166).',
      },
      u.roupaPropria
        ? {
            titulo: 'Roupa própria',
            texto:
              `Com o uniforme, ${g.empregado} usa a roupa comum que já tem: ${u.roupaPropria}. A loja não exige marca, modelo nem ` +
              'compra de peça nova. Se um dia exigir uma peça certa, ela passa a ser uniforme, e a loja a dá de graça (TST, ' +
              'Precedente Normativo 115).',
          }
        : null,
      {
        titulo: 'Uso e limpeza',
        texto:
          `${g.Empregado} usa o uniforme limpo e conservado, troca todo dia, e não empresta, não corta nem muda as peças. A ` +
          'lavagem comum fica com quem usa (CLT, art. 456-A, parágrafo único). Quem lida com alimento veste e tira o uniforme na loja e ' +
          'não o usa na rua (Anvisa, RDC 216/2004, item 4.6.3); essa troca é feita dentro do horário de trabalho (CLT, art. 4º, §2º, VIII).',
      },
      {
        titulo: 'Desgaste e troca',
        texto:
          `Cada peça tem prazo de uso de ${u.prazoMeses} meses, contados da entrega anotada na ficha. No fim do prazo, ou antes, se ` +
          'gastar pelo uso normal, a loja troca de graça, e a peça velha volta para a loja. O desgaste nunca se desconta (CLT, art. 2º).',
      },
      {
        titulo: 'Dano e perda',
        texto:
          'A peça estragada ou perdida por culpa (descuido, negligência ou imprudência) pode ser descontada do pagamento, como as ' +
          'partes combinam aqui; a estragada de propósito também (CLT, art. 462, §1º). Não se desconta a mancha ou o rasgo que o ' +
          'próprio trabalho causa, nem o furto ou o roubo sem culpa de quem usava. Antes de descontar, a loja mostra o que houve e o ' +
          'valor, ouve a explicação e anota tudo na ficha.',
      },
      {
        titulo: 'Conta do desconto',
        texto:
          `O desconto é de, no máximo, o valor da peça menos o tempo já usado: cada mês de uso, inteiro ou começado, tira 1/${u.prazoMeses} ` +
          `do valor. Exemplo: a perda por descuido de uma peça de ${reais(primeira.valorCentavos)} (${primeira.nome}) no ${mes}º mês de uso ` +
          `desconta até ${reais(exemplo)}. Passados os ${u.prazoMeses} meses, não há desconto. O desconto não é multa.`,
      },
      {
        titulo: 'Devolução',
        texto:
          `${d.intermitente ? `Entre uma convocação e outra, as peças ficam com ${g.empregado}, lavadas e guardadas. ` : ''}` +
          `No fim do contrato, ${g.empregado} devolve as peças até o dia do acerto, limpas e no estado em que o uso deixou. A que não ` +
          'voltar, sem motivo justo, entra na conta da cláusula "Conta do desconto". No acerto, a soma dos descontos não passa de um ' +
          'mês de remuneração (CLT, art. 477, §5º).',
      },
      {
        titulo: 'Como este termo vale',
        texto:
          'Faz parte do contrato de trabalho e não tira nenhum direito da lei, da convenção coletiva nem do contrato: se a convenção ' +
          'der mais, vale a convenção. Outra peça na lista ou outro valor pede um termo novo, assinado pelas duas partes.',
      },
    ]),
    aceite:
      `Eu, ${d.nome}, li este termo inteiro, pude tirar as minhas dúvidas antes de assinar, entendi e concordo com todos os termos. ` +
      'Vou cuidar das peças que receber e devolver no fim do contrato. Assino por vontade própria e recebo uma cópia.' +
      (d.menor18
        ? ` Eu, responsável legal de ${d.nome}, também li tudo, entendi, concordo e assisto esta assinatura (Código Civil, art. 1.634, VII).`
        : ''),
    ficha: { pecas: u.pecas.map((p) => ({ nome: p.nome, quantidade: p.quantidade })) },
    resumo: `${u.pecas.map((p) => `${p.nome}, ${p.quantidade}`).join('; ')}. Prazo de uso de ${u.prazoMeses} meses. A ficha de entregas vai junto.`,
  };
}
