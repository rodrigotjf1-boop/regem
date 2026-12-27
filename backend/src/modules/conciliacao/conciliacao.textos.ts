import { formatarReais } from '../../util/dinheiro';
import { contestarAte, debitoDe, type Canal, type Linha, type ParteDoMes, type Recebivel, type Situacao, type SituacaoDaTaxa } from './conciliacao.regras';

// AS FRASES DA CONCILIAÇÃO (protótipo `mockups/regem-conciliacao.html`): a tela e o Mister leem as mesmas, montadas da linha já avaliada
// — nenhuma refaz conta. Funções puras. O texto para perguntar ao canal (CN-14) sai pronto e quem manda é a pessoa: nada é enviado.

// ── os rótulos ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────

export const ROTULO_DO_CANAL: Record<Canal, string> = {
  ifood: 'iFood',
  '99': '99',
  maq: 'Maquininha',
  pix: 'Pix do cardápio',
  vale: 'Vale refeição',
  dep: 'Dinheiro depositado',
  anota: 'Anota AI · iFood Pago',
  fora: 'Sem venda',
};

export const ROTULO_DA_SITUACAO: Record<Situacao, string> = {
  retido: 'Retido',
  golpe: 'Devolvido por golpe',
  naocaiu: 'Não caiu',
  diferenca: 'Diferença a explicar',
  acima: 'Acima do combinado',
  semvenda: 'Sem venda',
  faltadado: 'Falta o dado',
  caminho: 'A caminho',
  aceito: 'Ajuste aceito',
  bateu: 'Bateu',
};

const ROTULO_DA_PARTE: Record<ParteDoMes, string> = {
  retido: 'Retido por quem paga',
  naocaiu: 'Não caiu',
  golpe: 'Devolvido por golpe',
  taxa: 'Taxa acima do combinado',
  exp: 'Explicado ou aceito',
  falta: 'A explicar',
};

export const ROTULO_DA_TAXA: Record<SituacaoDaTaxa, string> = {
  acima: 'Acima do combinado',
  prazo: 'Prazo acima',
  semcomb: 'Sem o combinado',
  falta: 'Falta o dado',
  igual: 'Igual ao combinado',
};

/** Quem paga, nas formas que a frase pede: "o iFood", "do iFood", "pelo iFood". */
export interface QuemPaga {
  nome: string;
  ele: string;
  dele: string;
  porEle: string;
}
const QUEM: Partial<Record<Canal, QuemPaga>> = {
  ifood: { nome: 'iFood', ele: 'o iFood', dele: 'do iFood', porEle: 'pelo iFood' },
  '99': { nome: '99', ele: 'a 99', dele: 'da 99', porEle: 'pela 99' },
  maq: { nome: 'maquininha', ele: 'a maquininha', dele: 'da maquininha', porEle: 'pela maquininha' },
  pix: { nome: 'provedor do Pix', ele: 'o provedor do Pix', dele: 'do provedor do Pix', porEle: 'pelo provedor do Pix' },
  vale: { nome: 'operadora do vale', ele: 'a operadora do vale', dele: 'da operadora do vale', porEle: 'pela operadora do vale' },
  anota: { nome: 'iFood Pago', ele: 'o iFood Pago', dele: 'do iFood Pago', porEle: 'pelo iFood Pago' },
};
export const quemPaga = (c: Canal): QuemPaga => QUEM[c] ?? { nome: 'canal', ele: 'o canal', dele: 'do canal', porEle: 'pelo canal' };
const ele = (c: Canal) => quemPaga(c).ele;
/** Onde se informa a taxa combinada com quem paga, como no menu. */
export const ondeEOCombinado = (c: Canal): string => (c === 'ifood' || c === '99' ? 'Delivery › Gestão do catálogo › Taxas e margem' : 'Financeiro › Formas de pagamento');
export const comMaiuscula = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** O rótulo de uma parte da diferença do mês. O retido diz por quem, quando é um canal só. */
export function rotuloDaParte(p: ParteDoMes, linhas: readonly Linha[]): string {
  const quem = p === 'retido' ? [...new Set(linhas.filter((l) => l.conta && debitoDe(l.recebivel, 'retido')).map((l) => l.recebivel.canal))] : [];
  return quem.length === 1 ? `Retido ${quemPaga(quem[0]).porEle}` : ROTULO_DA_PARTE[p];
}

// ── datas, valores e taxas por extenso ──────────────────────────────────────────────────────────────────────────────────────────

const DIAS_DA_SEMANA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

/** "16/12". */
export const dm = (dia: string): string => `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;
/** "16/12/2026". */
export const dma = (dia: string): string => `${dm(dia)}/${dia.slice(0, 4)}`;
/** "quarta, 16/12". */
export const diaEscrito = (dia: string): string => `${DIAS_DA_SEMANA[new Date(`${dia}T12:00:00Z`).getUTCDay()]}, ${dm(dia)}`;
/** "dezembro" (o mês vem como AAAA-MM). */
export const mesEscrito = (mes: string): string => MESES[Number(mes.slice(5, 7)) - 1];

/** "07 a 13/12", "30/11 a 06/12" ou "16/12". */
export function periodo(de: string, ate: string): string {
  if (de === ate) return dm(de);
  return de.slice(0, 7) === ate.slice(0, 7) ? `${de.slice(8, 10)} a ${dm(ate)}` : `${dm(de)} a ${dm(ate)}`;
}

/** "R$ 1.234,56", com o espaço comum e o sinal de menos na frente. */
export const reais = (centavos: number): string => `${centavos < 0 ? '−' : ''}${formatarReais(Math.abs(centavos)).replace(/\u00a0/g, ' ')}`;

/** 249 → "2,49%". */
export const taxaEmTexto = (centesimos: number): string => `${(centesimos / 100).toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}%`;
export const prazoEmTexto = (dias: number): string => (dias === 0 ? 'na hora' : dias === 1 ? 'em 1 dia' : `em ${dias} dias`);
export const quantos = (n: number, um: string, varios: string): string => `${n} ${n === 1 ? um : varios}`;

// ── a linha: a frase curta e o que a busca lê ───────────────────────────────────────────────────────────────────────────────────

/** O texto em que a busca da lista procura: o nome, o canal, a loja, o detalhe, os pedidos e o que o extrato mostra. */
export function textoDaBusca(l: Linha): string {
  const r = l.recebivel;
  return [
    r.nome,
    r.detalhe,
    r.loja,
    ROTULO_DO_CANAL[r.canal],
    ROTULO_DA_SITUACAO[l.situacao],
    ...r.debitos.flatMap((d) => [d.texto, d.pedido ?? '']),
    ...r.caiu.map((c) => c.texto ?? ''),
    r.extra?.quemCobra ?? '',
  ].join(' ');
}

const diasDepois = (r: Recebivel) => (r.prazo ? r.prazo.real - r.prazo.combinado : 0);

/** Uma linha só, para "O que pede você" e para o aviso do Mister. Vazia quando a linha não pede nada. */
export function fraseCurta(l: Linha): string {
  const r = l.recebivel;
  const ultimo = r.caiu[r.caiu.length - 1];
  switch (l.situacao) {
    case 'retido':
      return `${reais(debitoDe(r, 'retido'))} retido ${quemPaga(r.canal).porEle}. Você reconhece o contrato?`;
    case 'golpe': {
      const ate = r.extra?.contestarAte;
      return `${reais(debitoDe(r, 'golpe'))} devolvido por suspeita de golpe.${ate ? ` Contestar até ${dma(ate)}.` : ''}`;
    }
    case 'naocaiu':
      return `${reais(l.informadoCentavos ?? 0)}, previsto para ${diaEscrito(r.previsto!)}, não caiu.`;
    case 'diferenca': {
      const falta = debitoDe(r, 'falta');
      const dif = l.diferencaCentavos ?? 0;
      return falta ? `${reais(dif)} no repasse; falta entender ${reais(Math.abs(falta))}.` : `${reais(dif)} no repasse, com a explicação de cada parte. Falta você aceitar.`;
    }
    case 'acima':
      return debitoDe(r, 'taxa')
        ? `${reais(debitoDe(r, 'taxa'))} a mais na taxa${r.taxa?.cobrada != null && r.taxa.combinada != null ? ` (${taxaEmTexto(r.taxa.cobrada)} × ${taxaEmTexto(r.taxa.combinada)})` : ''}.`
        : `Caiu ${quantos(diasDepois(r), 'dia', 'dias')} depois do combinado.`;
    case 'semvenda':
      return `${reais(l.caiuCentavos)} em ${dm(ultimo.dia)}, sem venda.`;
    case 'faltadado':
      return `Falta ${r.falta}.`;
    default:
      return '';
  }
}

// ── a gaveta ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface Faixa {
  tom: 'crit' | 'warn' | 'info' | 'ok';
  titulo: string;
  texto: string;
}

const contasDe = (r: Recebivel) => [...new Set(r.caiu.map((c) => c.conta).filter((c): c is string => !!c))];

/** A faixa do alto da gaveta: o que aconteceu com este recebível. `extratoAte` é o último dia do extrato da loja dele. */
export function faixaDaGaveta(l: Linha, extratoAte: string | null): Faixa {
  const r = l.recebivel;
  const fim = extratoAte ? dm(extratoAte) : null;
  switch (l.situacao) {
    case 'retido': {
      const motivo = r.extra?.motivoDoRetido;
      return {
        tom: 'crit',
        titulo: `${comMaiuscula(ele(r.canal))} reteve este repasse`,
        texto:
          `Informou ${reais(l.informadoCentavos ?? 0)}${r.previsto ? ` para ${diaEscrito(r.previsto)}` : ''}${motivo ? `, com o motivo: ${motivo}` : ''}. ` +
          `Se você não reconhece, fale com ${ele(r.canal)} e com o seu banco pelo telefone do site oficial deles.`,
      };
    }
    case 'golpe': {
      const e = r.extra;
      return {
        tom: 'crit',
        titulo: 'Devolvido por suspeita de golpe',
        texto:
          `Saiu ${reais(debitoDe(r, 'golpe'))}${e?.devolvidoEm ? ` ${diaEscrito(e.devolvidoEm)}` : ''}: quem pagou disse ao banco dele que foi golpe. Não é erro de caixa.` +
          `${e?.contestarAte ? ` Dá para contestar até ${dma(e.contestarAte)}.` : ''}`,
      };
    }
    case 'naocaiu':
      return {
        tom: 'crit',
        titulo: 'Não caiu',
        texto: `${reais(l.informadoCentavos ?? 0)}, previsto para ${diaEscrito(r.previsto!)}. Procurei no extrato${fim ? ` até ${fim}` : ''}: nenhum crédito deste valor.`,
      };
    case 'diferenca': {
      const falta = debitoDe(r, 'falta');
      const explicado = debitoDe(r, 'exp');
      const dif = l.diferencaCentavos ?? 0;
      if (r.debitos.some((d) => d.naoCaiu))
        return { tom: 'warn', titulo: 'O dinheiro caiu depois de aceito', texto: 'Você tinha aceitado que ele não viria. Desfaça o ajuste para a conta fechar.' };
      return {
        tom: 'warn',
        titulo: dif < 0 ? `Veio ${reais(-dif)} menor que a soma` : `Veio ${reais(dif)} maior que a soma`,
        texto: [explicado ? `Os descontos com motivo explicam ${reais(Math.abs(explicado))}.` : '', falta ? `Falta entender ${reais(Math.abs(falta))}.` : 'Nada ficou sem explicação: falta você aceitar.']
          .filter(Boolean)
          .join(' '),
      };
    }
    case 'acima':
      return debitoDe(r, 'taxa')
        ? {
            tom: 'warn',
            titulo: `${comMaiuscula(ele(r.canal))} cobrou acima do combinado`,
            texto:
              r.taxa?.cobrada != null && r.taxa.combinada != null
                ? `${taxaEmTexto(r.taxa.cobrada)} no lugar de ${taxaEmTexto(r.taxa.combinada)}: ${reais(debitoDe(r, 'taxa'))} a mais em ${reais(r.taxa.baseCentavos)}.`
                : `${reais(debitoDe(r, 'taxa'))} a mais do que o combinado.`,
          }
        : { tom: 'warn', titulo: 'Caiu depois do prazo combinado', texto: `O combinado é ${quantos(r.prazo!.combinado, 'dia', 'dias')}; caiu em ${r.prazo!.real}. A taxa confere.` };
    case 'semvenda':
      return { tom: 'warn', titulo: 'Entrou dinheiro sem venda', texto: 'Nenhuma venda deste valor nos 7 dias de antes. Diga o que é, em "Isso é o quê?".' };
    case 'faltadado':
      return r.canal === 'ifood'
        ? {
            tom: 'info',
            titulo: 'Falta o dado: o iFood não conta ao Regem o que paga',
            texto: r.caiu.length
              ? `O Regem vê ${reais(r.vendCentavos)} de vendas e ${reais(l.caiuCentavos)} que o extrato chama de iFood, mas não sabe o que o iFood descontou. Não estima pela tabela.`
              : `O Regem vê ${reais(r.vendCentavos)} de vendas, mas não sabe quanto o iFood vai pagar nem quando. Não estima pela tabela.`,
          }
        : { tom: 'info', titulo: 'Falta o dado para conferir', texto: `Falta ${r.falta}.` };
    case 'caminho':
      return {
        tom: 'info',
        titulo: 'A caminho',
        texto:
          r.canal === 'dep'
            ? 'As sangrias ainda não apareceram no extrato como depósito. Se o dinheiro foi para outro lugar, não há o que esperar aqui.'
            : `${r.previsto ? `Previsto para ${diaEscrito(r.previsto)}. ` : ''}${fim ? `O extrato importado vai até ${fim}.` : 'Nenhum extrato desta loja foi importado.'}`,
      };
    case 'aceito': {
      const a = r.debitos.filter((d) => d.tipo === 'aceito');
      return {
        tom: 'ok',
        titulo: 'Diferença aceita',
        texto: a.map((d) => `${reais(d.centavos)}, aceita${d.dia ? ` na ${diaEscrito(d.dia)}` : ''}, com o PIN: "${d.texto}"`).join(' · '),
      };
    }
    default:
      return { tom: 'ok', titulo: 'Bateu', texto: 'O que caiu é o que devia cair, no prazo.' };
  }
}

/** Um número da gaveta e de onde ele veio; `falta` = ninguém informou ainda (CN-3). */
export interface OrigemDoNumero {
  numero: string;
  origem: string;
  falta?: boolean;
}

export function deOndeVem(l: Linha): OrigemDoNumero[] {
  const r = l.recebivel;
  const e = r.extra;
  const contas = contasDe(r);
  const extrato = `o extrato${contas.length ? ` da conta ${contas.join(' e ')}` : ''}`;
  const caiu: OrigemDoNumero = r.caiu.length ? { numero: 'Caiu', origem: r.caiu.some((c) => c.como === 'mao') ? `${extrato}, casado por você` : extrato } : { numero: 'Caiu', origem: `nada no ${extrato.slice(2)}` };
  const relatorio = e?.origem === 'arquivo' ? `o relatório importado${e.arquivo ? ` (${e.arquivo})` : ''}` : e?.origem === 'api' ? `o que ${ele(r.canal)} informa` : null;
  const semDado = (numero: string, falta: string): OrigemDoNumero => ({ numero, origem: `Falta: ${falta}`, falta: true });
  switch (r.canal) {
    case 'ifood':
      return [
        { numero: 'Vendas', origem: relatorio ?? 'os pedidos da semana, pela conta dos relatórios' },
        ...(relatorio ? r.partes.map((p) => ({ numero: p.rotulo, origem: relatorio })) : [semDado('Comissão, taxas e promoções', 'o iFood ainda não informa ao Regem.')]),
        caiu,
      ];
    case '99':
      return [
        { numero: 'Vendas', origem: e?.origem ? 'cada pedido da fatura da 99' : 'os pedidos da semana, pela conta dos relatórios' },
        ...(e?.origem ? r.partes.map((p) => ({ numero: p.rotulo, origem: 'o que a 99 informa de cada pedido, lido a cada 6 horas' })) : [semDado('Comissão, taxas e promoções', 'a 99 ainda não informou este repasse.')]),
        caiu,
      ];
    case 'maq':
      return [
        { numero: 'Vendas no cartão', origem: relatorio ?? 'as vendas pela forma de pagamento, pela conta dos relatórios' },
        { numero: 'Taxa combinada', origem: 'Financeiro › Formas de pagamento' },
        relatorio ? { numero: 'Taxa cobrada', origem: relatorio } : semDado('Taxa cobrada', 'o relatório da maquininha.'),
        caiu,
      ];
    case 'pix':
      return e?.pedidoId || debitoDe(r, 'golpe')
        ? [
            { numero: 'Devolução', origem: relatorio ?? 'o que você marcou' },
            { numero: 'Saiu', origem: r.caiu.some((c) => c.lancamentoId) ? extrato : 'o que você marcou: o extrato não mostra a linha' },
          ]
        : [
            { numero: 'Vendas', origem: relatorio ?? 'os pedidos pagos no Pix do cardápio' },
            relatorio ? { numero: 'Taxa do Pix', origem: relatorio } : semDado('Taxa do Pix', 'o relatório do provedor do Pix.'),
            caiu,
          ];
    case 'vale':
      return [
        { numero: 'Vendas', origem: relatorio ?? 'as vendas no vale pela forma de pagamento, pela conta dos relatórios' },
        r.partes.length ? { numero: 'Taxa e prazo combinados', origem: 'Financeiro › Formas de pagamento' } : semDado('Taxa e prazo combinados', 'informe em Financeiro › Formas de pagamento.'),
        caiu,
      ];
    case 'dep':
      return [{ numero: 'Sangrias', origem: 'as sangrias do caixa em dinheiro, sem as que foram gasto' }, caiu];
    case 'anota':
      return [{ numero: 'Vendas', origem: 'os pedidos do Anota AI pagos on-line, pela conta dos relatórios' }, semDado('Taxa', 'a planilha do portal do iFood Pago.'), caiu];
    default:
      return [caiu, { numero: 'Venda', origem: 'nenhuma do mesmo valor, de 7 dias antes a 1 dia depois' }];
  }
}

/** O que a pessoa tem em mãos para conferir ou para mostrar a quem cobra ("Prova pronta"). */
export function provaPronta(l: Linha): string[] {
  const r = l.recebivel;
  const p = r.pedidos ? quantos(r.pedidos, 'pedido', 'pedidos') : null;
  const doExtrato = r.caiu.length ? `O crédito no extrato: ${r.caiu.map((c) => `${reais(c.centavos)} em ${dm(c.dia)}`).slice(0, 5).join(', ')}.` : 'O extrato importado, sem o crédito.';
  switch (r.canal) {
    case 'ifood':
    case '99':
      return [
        p ? `${p} da semana, com o valor de cada um.` : 'As vendas da semana.',
        ...(r.debitos.some((d) => d.pedido) ? [`Os pedidos com desconto: ${r.debitos.filter((d) => d.pedido).map((d) => d.pedido).join(', ')}.`] : []),
        ...(l.situacao === 'retido' ? ['O repasse informado como retido, com o motivo.'] : l.deviaCentavos !== null ? [`O repasse que ${ele(r.canal)} informou.`] : []),
        doExtrato,
      ];
    case 'maq':
      return [r.taxa?.combinada != null ? `O combinado: ${taxaEmTexto(r.taxa.combinada)}.` : 'O combinado ainda não foi informado.', r.extra?.origem ? 'O relatório da maquininha, dia por dia.' : 'As vendas no cartão, dia por dia.', doExtrato];
    case 'pix':
      // Pelo dia da devolução, e não pela situação: a perda aceita continua com a mesma prova.
      return r.extra?.devolvidoEm ? [`O pedido ${r.extra.pedido ?? ''}: o pagamento, a entrega e a hora.`.replace('  ', ' '), 'A devolução, com o dia e o valor.'] : ['Os pedidos pagos no Pix do cardápio.', doExtrato];
    case 'vale':
      return ['As vendas no vale, dia por dia.', ...(r.prazo ? [`O combinado: ${prazoEmTexto(r.prazo.combinado)}.`] : []), doExtrato];
    case 'dep':
      return ['As sangrias do caixa que não foram gasto, dia por dia.', doExtrato];
    default:
      return [doExtrato];
  }
}

/** Quem é a loja, para o texto que ela manda. */
export interface QuemPergunta {
  empresa: string;
  loja: string;
  cnpj: string | null;
}

const cnpjEscrito = (cnpj: string) => cnpj.replace(/^(\w{2})(\w{3})(\w{3})(\w{4})(\w{2})$/, '$1.$2.$3/$4-$5');
const lista = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} e ${xs[xs.length - 1]}`);

/** O texto para perguntar a quem paga (CN-14). Nulo quando a linha não tem o que perguntar. O Regem não manda: a pessoa copia. */
export function perguntaPronta(l: Linha, quem: QuemPergunta): { para: string; texto: string } | null {
  const r = l.recebivel;
  const para = QUEM[r.canal]?.nome;
  if (!para) return null;
  const nos = `${quem.empresa}, ${quem.loja}${quem.cnpj ? `, CNPJ ${cnpjEscrito(quem.cnpj)}` : ''}.`;
  const vendas = r.de && r.ate ? periodo(r.de, r.ate) : null;
  const informado = reais(l.informadoCentavos ?? 0);
  const caiu = r.caiu[r.caiu.length - 1];
  // Aceitar a perda não tira o direito de contestar: o texto da devolução continua à mão.
  switch (l.situacao === 'aceito' && r.chave.startsWith('golpe:') ? 'golpe' : l.situacao) {
    case 'retido':
      return {
        para,
        texto:
          `${nos} O repasse${r.previsto ? ` de ${dma(r.previsto)}` : ''}, ${informado}, foi informado como retido${r.extra?.motivoDoRetido ? ` por ${r.extra.motivoDoRetido}` : ''}. ` +
          'Não reconheço esse contrato. Peço o número do contrato, a instituição e a data.',
      };
    case 'golpe': {
      const e = r.extra;
      return {
        para,
        texto:
          `${nos} Pedido ${e?.pedido ?? ''}, pago no Pix${e?.pagoEm ? ` em ${dma(e.pagoEm)}` : ''}, ${reais(debitoDe(r, 'golpe') || debitoDe(r, 'aceito'))}${e?.entregueEm ? `, entregue em ${dma(e.entregueEm)}` : ''}. ` +
          `Devolvido${e?.devolvidoEm ? ` em ${dma(e.devolvidoEm)}` : ''} por suspeita de golpe. Peço a análise da contestação; o registro da entrega vai junto.`,
      };
    }
    case 'naocaiu':
      return {
        para,
        texto:
          `Olá. ${nos} O repasse${vendas ? ` das vendas de ${vendas}` : ''}, ${informado}, previsto para ${dma(r.previsto!)}, não caiu na conta cadastrada. ` +
          'Peço a data do pagamento e o comprovante.',
      };
    case 'diferenca': {
      const pedidos = r.debitos.filter((d) => d.tipo === 'exp' && d.pedido).map((d) => `${d.pedido} (${reais(d.centavos)})`);
      const falta = debitoDe(r, 'falta');
      return {
        para,
        texto:
          `Olá. ${nos} No repasse${caiu ? ` de ${dma(caiu.dia)}` : ''}${vendas ? ` (vendas de ${vendas})` : ''}, recebi ${reais(l.caiuCentavos)}; a soma dos pedidos dá ${reais(l.deviaCentavos ?? 0)}. ` +
          `${pedidos.length ? `Há desconto ${pedidos.length === 1 ? 'no pedido' : 'nos pedidos'} ${lista(pedidos)}. ` : ''}` +
          `${falta ? `Falta explicar ${reais(Math.abs(falta))}. ` : ''}Peço o detalhe${falta ? ' desse valor' : ' de cada desconto'}.`,
      };
    }
    case 'acima':
      return debitoDe(r, 'taxa')
        ? {
            para,
            texto:
              `Olá. ${nos} ` +
              (r.taxa?.cobrada != null && r.taxa.combinada != null
                ? `A taxa combinada é ${taxaEmTexto(r.taxa.combinada)}${vendas ? ` e, nas vendas de ${vendas},` : ' e'} foi cobrado ${taxaEmTexto(r.taxa.cobrada)}: ${reais(debitoDe(r, 'taxa'))} a mais em ${reais(r.taxa.baseCentavos)}. `
                : `Foram cobrados ${reais(debitoDe(r, 'taxa'))} acima do combinado. `) +
              'Peço a revisão e a devolução da diferença.',
          }
        : {
            para,
            texto:
              `Olá. ${nos} As vendas${vendas ? ` de ${vendas}` : ''} (${reais(r.vendCentavos)}) caíram em ${dma(caiu.dia)}, ${r.prazo!.real} dias depois; ` +
              `o combinado é de até ${r.prazo!.combinado} dias. Peço a explicação.`,
          };
    default:
      return null;
  }
}

/** O texto do prazo para contestar, com o dia (CN-10). */
export const prazoParaContestar = (devolvidoEm: string): string => `Contestar até ${dma(contestarAte(devolvidoEm))} (80 dias).`;
