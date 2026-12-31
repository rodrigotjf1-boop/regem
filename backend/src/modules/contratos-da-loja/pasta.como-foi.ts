import { dataNoFusoDaLoja } from '../../common/data';
import { fusoValido } from '../../common/dia-util';
import { quandoFoi } from '../dados-da-loja/dados.frases';
import { lerPapeisDoCaso, type PapelMandado } from '../pacote-contador/pacote-avulso.service';
import type { Executor } from './contratos.comum';
import type { PastaGravada } from './pasta.banco';

// O QUE ACONTECEU com cada pasta que saiu: se o e-mail foi, se o advogado abriu, se confirmou. A gaveta, a lista e o Mister dizem o que sai daqui.
// "Mandada" só com a entrega registrada (V142).

/** Cada pasta que já foi, com o que se sabe dela. */
export interface PastaQueFoi {
  id: string;
  quando: string;
  /** O dia em que foi, no relógio da loja. */
  dia: string;
  quem: string | null;
  para: string;
  papeis: number;
  /** "Mandada, e ainda não abriu", "O e-mail está saindo"… */
  frase: string;
  tom: 'ok' | 'info' | 'warn';
  /** O e-mail saiu. */
  foi: boolean;
  abriu: boolean;
  /** O link ainda abre: dá para lembrar quem recebeu, e para parar. */
  vale: boolean;
}

export async function comoForam(ex: Executor, tenantId: string, L: readonly PastaGravada[], fuso: string | null, hoje: string): Promise<PastaQueFoi[]> {
  const links = await lerPapeisDoCaso(ex, tenantId, 'contrato', L.map((p) => p.id));
  return L.map((p) => {
    const l = links.get(p.id)?.[0];
    return {
      id: p.id, quando: quandoFoi(p.em, fuso, hoje), dia: dataNoFusoDaLoja(p.em, fusoValido(fuso)), quem: p.quem, para: p.nomes, papeis: p.itens.length,
      foi: l?.situacao === 'mandado', abriu: !!(l?.abriuEm || l?.recebeuEm), vale: !!l?.vale, ...fraseDoLink(l, fuso, hoje),
    };
  });
}

function fraseDoLink(l: PapelMandado | undefined, fuso: string | null, hoje: string): Pick<PastaQueFoi, 'frase' | 'tom'> {
  const em = (iso: string): string => quandoFoi(new Date(iso), fuso, hoje);
  if (!l) return { frase: 'O link desta pasta não existe mais', tom: 'info' };
  if (l.parado === 'desfeito') return { frase: 'Você parou o link', tom: 'info' };
  if (l.situacao === 'saindo') return { frase: l.frase ?? 'O e-mail está saindo', tom: 'info' };
  if (l.situacao !== 'mandado') return { frase: l.frase ?? 'O e-mail não saiu', tom: 'warn' };
  if (l.recebeuEm) return { frase: `Confirmou que recebeu, ${em(l.recebeuEm)}`, tom: 'ok' };
  if (l.abriuEm) return { frase: `Abriu, ${em(l.abriuEm)}`, tom: 'ok' };
  return l.vale ? { frase: 'Mandada, e ainda não abriu', tom: 'ok' } : { frase: 'O link não abre mais, e ninguém abriu a pasta', tom: 'warn' };
}
