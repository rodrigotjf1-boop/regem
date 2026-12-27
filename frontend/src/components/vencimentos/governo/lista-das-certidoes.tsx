'use client';

import type { CertidaoDaLista } from '@/lib/api-governo';
import type { PapelDaLista } from '@/lib/api-vencimentos';
import { SELO_DA_CERTIDAO, deOnde, diaSeguroDaCertidao, ehCertidao, valeAteDaCertidao, type LinhaDeVencimentos } from '@/lib/governo';
import { NomeComApoio, Selo, texto2, type Coluna } from '@/components/ui/lista';
import { DoisAndares } from './pecas';

// AS COLUNAS DAS CERTIDÕES em Vencimentos › Papéis e prazos: as da lista só delas (o tipo "Certidão") e a célula delas em cada coluna da
// lista junta, onde a linha do papel continua como está.

const nome = (c: CertidaoDaLista) => <NomeComApoio nome={c.nome} apoio={`${c.orgao} · ${deOnde(c)}`} />;
const situacao = (c: CertidaoDaLista) => (
  <span className="block">
    <Selo tom={SELO_DA_CERTIDAO[c.situacao].tom}>{SELO_DA_CERTIDAO[c.situacao].rotulo}</Selo>
    {c.alguemDepende && (
      <span className="mt-1 block">
        <Selo tom="info">Alguém depende</Selo>
      </span>
    )}
  </span>
);
const diaSeguro = (c: CertidaoDaLista) => <DoisAndares d={diaSeguroDaCertidao(c)} />;
const valeAte = (c: CertidaoDaLista) => <DoisAndares d={valeAteDaCertidao(c)} />;

export const COLUNAS_DAS_CERTIDOES: Coluna<CertidaoDaLista>[] = [
  { titulo: 'Certidão', celula: nome },
  { titulo: 'Situação', celula: situacao },
  { titulo: 'Último dia seguro', celula: diaSeguro },
  { titulo: 'Vale até', celula: valeAte },
  { titulo: 'Quem tira', celula: (c) => c.quemTira },
];

/** A certidão em cada coluna que a lista dos papéis tem (as de sempre e as do leitor de documentos). */
const NA_COLUNA: Record<string, (c: CertidaoDaLista) => React.ReactNode> = {
  Papel: nome,
  Situação: situacao,
  'Último dia seguro': diaSeguro,
  Vence: valeAte,
  'Próxima data': (c) =>
    c.venceEm ? (
      <span className="block break-words">
        Vale até
        <DoisAndares d={valeAteDaCertidao(c)} />
      </span>
    ) : (
      <span className={texto2}>Sem data</span>
    ),
  'Quem cuida': (c) => c.quemTira,
};
export const comAsCertidoes = (colunas: readonly Coluna<PapelDaLista>[]): Coluna<LinhaDeVencimentos>[] =>
  colunas.map((c) => ({ ...c, celula: (r: LinhaDeVencimentos) => (ehCertidao(r) ? (NA_COLUNA[c.titulo]?.(r) ?? null) : c.celula(r)) }));
