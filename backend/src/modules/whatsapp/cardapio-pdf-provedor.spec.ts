import { BadRequestException } from '@nestjs/common';
import { WhatsappProvedorService } from './whatsapp-provedor.service';
import { CARDAPIO_EM_IMAGEM, ImagensDoCardapio } from '../../common/cardapio-em-imagem';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CARDÁPIO PELA VIA DA LOJA. Bloco 6 do plano do robô (01/11/2026): o botão "Enviar cardápio" da caixa de conversas só
// mandava pela Evolution — na loja da API oficial dava erro; o mesmo PDF passou a ir pela via da loja. PC-3 (pedido do dono
// de 11/12/2026): o botão manda o cardápio em IMAGENS (2 folhas, 3 no máximo), e o PDF fica só para quando as imagens não
// saem do lado do Regem.

/** O banco só para a pergunta "qual o provedor da loja?" (select … from cardapio_config where …). */
const bancoDaLoja = (provedor: 'cloud' | 'evolution') =>
  ({ select: () => ({ from: () => ({ where: async () => [{ provedor }] }) }) }) as any;

const FOLHAS: ImagensDoCardapio = {
  urls: ['https://x.supabase.co/storage/v1/object/public/midia/t-1/cardapio-em-imagem/c/abc-1-de-2.png', 'https://x.supabase.co/storage/v1/object/public/midia/t-1/cardapio-em-imagem/c/abc-2-de-2.png'],
  legendas: ['Cardápio · Loja (1 de 2)', 'Cardápio · Loja (2 de 2)\nCom as fotos: app.dmsregem.com/c/tok'],
  itens: 69,
  fora: 0,
};

/**
 * O serviço com as duas vias falsas. `imagens`: o que o cardápio em imagem responde — as folhas, um erro, ou `undefined`
 * para o app montado sem o módulo do cardápio. `falhaNaFolha`: a folha (1, 2…) cujo envio a via recusa.
 */
function servico(provedor: 'cloud' | 'evolution', o: { imagens?: ImagensDoCardapio | Error; falhaNaFolha?: number } = {}) {
  const chamadas: any[] = [];
  let folha = 0;
  const imagemFalsa = (via: string) => async (t: string, n: string, url: string, legenda: string) => {
    folha++;
    if (folha === o.falhaNaFolha) throw new BadRequestException(`Falha ao enviar a imagem (400): folha ${folha}`);
    chamadas.push([via, t, n, url.split('/').pop(), legenda]);
    return { ok: true, id: `id-${folha}` };
  };
  const evolution = {
    pdfDoCardapio: async (t: string, c?: string) => {
      chamadas.push(['pdf', t, c ?? null]);
      return { pdf: Buffer.from('%PDF'), arquivo: 'cardapio-loja.pdf', legenda: 'Cardápio · Loja', itens: 12 };
    },
    enviarCardapio: async (t: string, n: string, c?: string) => {
      chamadas.push(['evolution-pdf', t, n, c ?? null]);
      return { ok: true, itens: 12 };
    },
    enviarImagem: imagemFalsa('evolution'),
  } as any;
  const cloud = {
    enviarDocumentoPdf: async (t: string, n: string, pdf: Buffer, arquivo: string, legenda: string) => {
      chamadas.push(['oficial-pdf', t, n, pdf.toString(), arquivo, legenda]);
      return { ok: true, id: 'wamid.X' };
    },
    enviarImagem: imagemFalsa('oficial'),
  } as any;
  const modulos =
    o.imagens === undefined
      ? undefined
      : ({
          get: (nome: string, opcoes: any) => {
            expect([nome, opcoes]).toEqual([CARDAPIO_EM_IMAGEM, { strict: false }]);
            return {
              imagens: async (t: string, c: string | null) => {
                chamadas.push(['desenho', t, c]);
                if (o.imagens instanceof Error) throw o.imagens;
                return o.imagens;
              },
            };
          },
        } as any);
  return { svc: new WhatsappProvedorService(bancoDaLoja(provedor), {} as any, evolution, cloud, modulos), chamadas };
}

describe('cardápio pela via da loja (PC-3: em imagens; o PDF de reserva)', () => {
  it('loja da API oficial: as folhas vão como imagem, uma mensagem por folha, cada uma com a sua legenda', async () => {
    const { svc, chamadas } = servico('cloud', { imagens: FOLHAS });
    expect(await svc.enviarCardapio('t-1', '5521987654321', 'card-1')).toEqual({ ok: true, itens: 69, forma: 'imagem', imagens: 2, fora: 0 });
    expect(chamadas).toEqual([
      ['desenho', 't-1', 'card-1'],
      ['oficial', 't-1', '5521987654321', 'abc-1-de-2.png', 'Cardápio · Loja (1 de 2)'],
      ['oficial', 't-1', '5521987654321', 'abc-2-de-2.png', 'Cardápio · Loja (2 de 2)\nCom as fotos: app.dmsregem.com/c/tok'],
    ]);
  });

  it('loja com o WhatsApp por QR: as mesmas folhas pela Evolution; sem cardápio escolhido, o da empresa', async () => {
    const { svc, chamadas } = servico('evolution', { imagens: { ...FOLHAS, fora: 7 } });
    expect(await svc.enviarCardapio('t-1', '5521987654321')).toEqual({ ok: true, itens: 69, forma: 'imagem', imagens: 2, fora: 7 });
    expect(chamadas.map((c) => c[0])).toEqual(['desenho', 'evolution', 'evolution']);
    expect(chamadas[0]).toEqual(['desenho', 't-1', null]);
  });

  it('as imagens não saem do lado do Regem (sem o armazenamento, cardápio desligado): vai o PDF de antes, nas duas vias', async () => {
    const oficial = servico('cloud', { imagens: new Error('Armazenamento indisponível.') });
    expect(await oficial.svc.enviarCardapio('t-1', '5521987654321', 'card-1')).toEqual({ ok: true, itens: 12, forma: 'pdf' });
    expect(oficial.chamadas).toEqual([
      ['desenho', 't-1', 'card-1'],
      ['pdf', 't-1', 'card-1'],
      ['oficial-pdf', 't-1', '5521987654321', '%PDF', 'cardapio-loja.pdf', 'Cardápio · Loja'],
    ]);

    const qr = servico('evolution', { imagens: new Error('Cardápio indisponível.') });
    expect(await qr.svc.enviarCardapio('t-1', '5521987654321')).toEqual({ ok: true, itens: 12, forma: 'pdf' });
    expect(qr.chamadas).toEqual([['desenho', 't-1', null], ['evolution-pdf', 't-1', '5521987654321', null]]);
  });

  it('o app sem o módulo do cardápio (ou sem folha nenhuma): o PDF', async () => {
    const sem = servico('cloud');
    expect(await sem.svc.enviarCardapio('t-1', '5521987654321')).toEqual({ ok: true, itens: 12, forma: 'pdf' });
    const vazio = servico('evolution', { imagens: { urls: [], legendas: [], itens: 0, fora: 0 } });
    expect(await vazio.svc.enviarCardapio('t-1', '5521987654321')).toEqual({ ok: true, itens: 12, forma: 'pdf' });
  });

  it('a via recusa a 1ª folha: o erro da via, como em qualquer envio, e não vai o PDF por cima', async () => {
    const { svc, chamadas } = servico('cloud', { imagens: FOLHAS, falhaNaFolha: 1 });
    await expect(svc.enviarCardapio('t-1', '5521987654321')).rejects.toThrow('Falha ao enviar a imagem (400): folha 1');
    expect(chamadas.map((c) => c[0])).toEqual(['desenho']);
  });

  it('a 2ª folha falha com a 1ª já no celular: 400 dizendo quantas saíram', async () => {
    const { svc } = servico('evolution', { imagens: FOLHAS, falhaNaFolha: 2 });
    const erro = await svc.enviarCardapio('t-1', '5521987654321').catch((e) => e);
    expect(erro).toBeInstanceOf(BadRequestException);
    expect(erro.message).toBe('Saíram 1 de 2 imagens do cardápio; a 2ª não foi: Falha ao enviar a imagem (400): folha 2');
  });

  it('número sem dígito: recusa antes de desenhar', async () => {
    const { svc, chamadas } = servico('cloud', { imagens: FOLHAS });
    await expect(svc.enviarCardapio('t-1', '  ')).rejects.toThrow('Número inválido.');
    expect(chamadas).toEqual([]);
  });
});
