import { DocumentoMontado, genero, Sexo } from './comum';

// O TERMO DE USO DE IMAGEM E VOZ, versão 1 (protótipo, aba "Contrato e assinatura", "O contrato por dentro", linhas
// 3194–3203): opcional, em envelope À PARTE; recusar não trava nada (CI-19). Pelo modelo da contabilidade da loja (12 meses e
// 15 dias úteis são os exemplos do modelo). Sem o termo, nenhuma foto de colaborador vai ao marketing (Constituição Federal,
// art. 5º, X); é consentimento, que se pode retirar (LGPD, arts. 7º, I, e 8º, §5º). NÃO MUDE ESTE ARQUIVO: texto novo =
// `termo-imagem-v2.ts`.

export const VERSAO_TERMO_IMAGEM = 'termo-imagem-v1';

export interface DadosDoTermo {
  nome: string;
  primeiroNome: string;
  cpf: string;
  sexo: Sexo;
  razaoSocial: string;
}

export function termoDeImagemV1(d: DadosDoTermo): DocumentoMontado {
  const g = genero(d.sexo);
  return {
    codigo: 'termo_imagem',
    versao: VERSAO_TERMO_IMAGEM,
    titulo: 'Termo de uso de imagem e voz (opcional)',
    abertura: `${d.nome}, CPF ${d.cpf}, autoriza a ${d.razaoSocial} a usar fotos e vídeos em que ${g.aparece}, com a voz, no marketing da loja.`,
    clausulas: [
      { titulo: 'Voluntário', texto: `Assinar é escolha ${g.dele}; recusar não traz punição nem muda o contrato.` },
      { titulo: 'Sem pagamento', texto: 'O uso não é pago.' },
      { titulo: 'Prazo', texto: 'Vale por 12 meses ou enquanto durar o contrato.' },
      {
        titulo: 'Desistir',
        texto:
          `${d.primeiroNome} pode desistir quando quiser; as publicações saem em até 15 dias úteis depois da saída ou da ` +
          'desistência (LGPD, art. 8º, §5º).',
      },
    ],
    resumo: `${d.primeiroNome} pediu o termo no link. Vai num envelope separado: recusar não trava nada.`,
  };
}
