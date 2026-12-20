import { aceite } from './clausulas-v2';
import { DocumentoMontado, genero } from './comum';
import type { DadosDoTermo } from './termo-imagem-v1';

// O TERMO DE USO DE IMAGEM E VOZ, versão 2 (pedido do dono de 20/12/2026: "incluir os direitos de imagem"). As cinco cláusulas do
// modelo que a contabilidade da loja mandou (orientação escrita de 15/12/2026): o objeto e a finalidade com a proibição do uso
// que atinja a honra; os meios e a abrangência; voluntário e sem pagamento; o prazo, a desistência e a retirada (12 meses e 15
// dias úteis são os exemplos do modelo), com a ressalva dos impressos e dos registros; e a LGPD. Segue opcional, em envelope À
// PARTE (CI-19): exigido para trabalhar, o consentimento não seria escolha (LGPD, art. 8º). O prazo ficou um só: 12 meses da
// assinatura, e acaba antes se o contrato terminar. NÃO MUDE ESTE ARQUIVO: texto novo = `termo-imagem-v3.ts`.

export const VERSAO_TERMO_IMAGEM_V2 = 'termo-imagem-v2';

export interface DadosDoTermoV2 extends DadosDoTermo {
  /** O CNPJ com a máscara, ou '' (o termo se monta sem ele). */
  cnpj: string;
}

export function termoDeImagemV2(d: DadosDoTermoV2): DocumentoMontado {
  const g = genero(d.sexo);
  return {
    codigo: 'termo_imagem',
    versao: VERSAO_TERMO_IMAGEM_V2,
    titulo: 'Termo de uso de imagem e voz (opcional)',
    abertura:
      `${d.nome}, CPF ${d.cpf}, autoriza a ${d.razaoSocial}${d.cnpj ? `, CNPJ ${d.cnpj}` : ''}, a usar a sua imagem (as fotos e os ` +
      `vídeos em que ${g.aparece}) e a sua voz, nestas condições:`,
    clausulas: [
      {
        titulo: '1. Para quê',
        texto:
          'Para divulgar a loja: uso institucional, promocional e interno. É proibido qualquer uso que atinja a honra, a reputação ou ' +
          'a dignidade de quem aparece (Constituição Federal, art. 5º, X).',
      },
      {
        titulo: '2. Onde',
        texto:
          'No site, no cardápio digital, nas redes sociais oficiais da loja, em campanhas digitais, folhetos e materiais internos, no ' +
          'Brasil e fora dele.',
      },
      {
        titulo: '3. Voluntário e sem pagamento',
        texto:
          `Assinar é escolha ${g.dele}, e o uso não é pago. Não assinar, ou desistir depois, não traz punição nem muda o contrato, as ` +
          'convocações ou o pagamento.',
      },
      {
        titulo: '4. Prazo e desistência',
        texto:
          'Vale por 12 meses a partir da assinatura e acaba antes se o contrato de trabalho terminar. ' +
          `${d.primeiroNome} pode desistir quando quiser, avisando a loja pelo WhatsApp ou por escrito. Nos dois casos, a loja não ` +
          'publica mais nada novo e tira do ar, em até 15 dias úteis, o que publicou. Ficam de fora os impressos já feitos e os ' +
          'registros históricos.',
      },
      {
        titulo: '5. Dados pessoais',
        texto:
          'A imagem e a voz são dados pessoais, usados só para o que está neste termo, com este consentimento (LGPD, arts. 7º, I, e ' +
          '8º, §5º). Para ver, corrigir ou retirar, basta pedir à loja (LGPD, art. 18).',
      },
    ],
    aceite: aceite('termo', d.nome),
    resumo: `${d.primeiroNome} pediu o termo no link. Vai num envelope separado: recusar não trava nada.`,
  };
}
