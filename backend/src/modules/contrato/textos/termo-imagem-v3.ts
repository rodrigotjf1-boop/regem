import { aceite } from './clausulas-v3';
import { DocumentoMontado, genero } from './comum';
import type { DadosDoTermoV2 } from './termo-imagem-v2';

// O TERMO DE USO DE IMAGEM E VOZ, versão 3 (pedido do dono de 20/12/2026: "imagem e voz" e "cláusula sem brecha"). As cinco
// cláusulas da versão 2 (o modelo da contabilidade da loja), com o que fechava as brechas:
// - "O que a loja não faz" (nova): editar para mudar o sentido, e criar ou imitar a imagem ou a voz com inteligência
//   artificial ou outro meio — o uso que vai além do autorizado é o que a Justiça condena (Código Civil, art. 20; STJ, Súmula
//   403: a publicação não autorizada com fim comercial gera indenização sem prova do prejuízo).
// - "Onde": as páginas da loja nos aplicativos de entrega entram pelo nome; nada de ceder a terceiros.
// - "Prazo e desistência": no fim do contrato ou na desistência, a loja TIRA das páginas e perfis dela o que publicou — o TRT da
//   3ª Região condenou a loja que deixou no ar, depois da saída, os vídeos autorizados durante o contrato. Ficam só os impressos
//   já distribuídos e o arquivo interno, que não volta a ser publicado.
// - Voz: dito pela Constituição, art. 5º, XXVIII, "a" ("a reprodução da imagem e voz humanas").
// Segue opcional e À PARTE (CI-19; LGPD, art. 8º), e não é oferecido a quem tem menos de 18 anos (o responsável legal teria de
// assinar, e o Regem ainda não pede essa assinatura: `montar-envelope.ts`). NÃO MUDE ESTE ARQUIVO: texto novo = `termo-imagem-v4.ts`.

export const VERSAO_TERMO_IMAGEM_V3 = 'termo-imagem-v3';

export function termoDeImagemV3(d: DadosDoTermoV2): DocumentoMontado {
  const g = genero(d.sexo);
  return {
    codigo: 'termo_imagem',
    versao: VERSAO_TERMO_IMAGEM_V3,
    titulo: 'Termo de uso de imagem e voz (opcional)',
    abertura:
      `${d.nome}, CPF ${d.cpf}, autoriza a ${d.razaoSocial}${d.cnpj ? `, CNPJ ${d.cnpj}` : ''}, a usar a sua imagem (as fotos e os ` +
      `vídeos em que ${g.aparece}) e a sua voz, só nestas condições (Constituição Federal, art. 5º, X e XXVIII, "a"; Código Civil, ` +
      'art. 20):',
    clausulas: [
      {
        titulo: '1. Para quê',
        texto:
          'Para divulgar a loja: uso institucional, promocional e interno. É proibido qualquer uso que atinja a honra, a reputação ou ' +
          'a dignidade de quem aparece (Constituição Federal, art. 5º, X).',
      },
      {
        titulo: '2. O que a loja não faz',
        texto:
          'Não edita a imagem nem a voz para mudar o sentido do que foi mostrado ou dito. Não cria, com inteligência artificial ou de ' +
          `qualquer outro jeito, imagem, vídeo ou voz que imite ${d.primeiroNome}. Não vende nem cede a imagem ou a voz a outra ` +
          'empresa.',
      },
      {
        titulo: '3. Onde',
        texto:
          'No site, no cardápio digital, nas redes sociais oficiais da loja, nas páginas da loja nos aplicativos de entrega, em ' +
          'campanhas digitais, folhetos e materiais internos, no Brasil e fora dele.',
      },
      {
        titulo: '4. Voluntário e sem pagamento',
        texto:
          `Assinar é escolha ${g.dele}, e o uso não é pago, nem agora nem depois. Não assinar, ou desistir depois, não traz punição ` +
          'nem muda o contrato, as convocações ou o pagamento.',
      },
      {
        titulo: '5. Prazo e desistência',
        texto:
          'Vale por 12 meses a partir da assinatura e acaba antes se o contrato de trabalho terminar. ' +
          `${d.primeiroNome} pode desistir quando quiser, avisando a loja pelo WhatsApp ou por escrito. Nos dois casos, a loja não ` +
          'publica mais nada novo e, em até 15 dias úteis, tira das páginas e perfis dela o que publicou e para os anúncios pagos ' +
          'com a imagem ou a voz. Ficam só os impressos já distribuídos e o arquivo interno da loja, que não volta a ser publicado.',
      },
      {
        titulo: '6. Dados pessoais',
        texto:
          'A imagem e a voz são dados pessoais, usados só para o que está neste termo, com este consentimento (LGPD, arts. 7º, I, e ' +
          '8º, §5º). Para ver, corrigir ou retirar, basta pedir à loja (LGPD, art. 18).',
      },
    ],
    aceite: aceite('termo', d.nome),
    resumo: `${d.primeiroNome} pediu o termo no link. Vai num envelope separado: recusar não trava nada.`,
  };
}
