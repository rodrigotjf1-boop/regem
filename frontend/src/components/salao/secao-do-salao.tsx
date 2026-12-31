'use client';

import { useMemo, useState } from 'react';
import { Falhou } from '@/components/financeiro/contas/leitura';
import { Carregando, DE_NOVO_MS, useTela } from '@/components/manutencao/pecas';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { texto2 } from '@/components/ui/lista';
import { Partes } from '@/components/ui/partes';
import { apiSalao } from '@/lib/api-regras-do-salao';
import { hojeDaLoja, ondeEstao, type AbaDoSalao } from '@/lib/regras-do-salao';
import { GavetaDosAjustes } from './ajustes-do-salao';
import { CobrancasDaConta } from './cobrancas-da-conta';
import { OQueALojaFaz } from './o-que-a-loja-faz';
import { ID_DAS_COBRANCAS, ID_DO_TITULO } from './pecas';
import { PlacasENoites } from './placas-e-noites';

// CHECKLIST & REGISTROS › SALÃO (protótipo `mockups/regem-salao-e-treino.html`, ST-1 a ST-8; migs 649 e 658, só na nuvem, desligado de fábrica):
// as placas que a lei pede na cidade da loja, a noite de show e as cobranças que a regra não deixa. O Regem mostra e avisa: não mexe na conta de
// ninguém, nem na escala.

export type ParteDoSalao = 'placas' | 'cobrancas';
const PARTES: { key: ParteDoSalao; label: string }[] = [
  { key: 'placas', label: 'Placas e noites' },
  { key: 'cobrancas', label: 'Cobranças da conta' },
];
const DIZ: Record<ParteDoSalao, string> = {
  placas: 'As placas e os avisos que a lei pede na sua cidade, com a foto de cada loja. E o que muda na noite de show.',
  cobrancas: 'O que saiu na conta do cliente sem a regra deixar. O Regem mostra e explica. Quem decide é você.',
};
const endereco = (p: ParteDoSalao): string => (p === 'cobrancas' ? '/docs?aba=salao&parte=cobrancas' : '/docs?aba=salao');

type Aberto = { o: 'respostas'; lojaId?: string } | { o: 'ajustes' } | null;

/** `treino`: as aulas de 2 minutos também estão ligadas. Os ajustes são os mesmos, e a cobrança que se repete leva até elas. */
export function SecaoDoSalao({ parteInicial, lojaInicial, treino }: { parteInicial: ParteDoSalao; lojaInicial: string; treino: boolean }) {
  const [parte, setParte] = useState<ParteDoSalao>(parteInicial);
  const { l, carregar, aceitar } = useTela(apiSalao.aba, 0, 'Não consegui abrir as placas agora. As fotos estão guardadas.', DE_NOVO_MS);
  const escolher = (p: ParteDoSalao) => {
    setParte(p);
    window.history.replaceState(null, '', endereco(p));
  };
  return (
    <div className="space-y-4">
      <Partes partes={PARTES} ativa={parte} aoEscolher={escolher} rotulo="Partes de Salão" />
      {l.tipo === 'lendo' ? (
        <Carregando texto="Lendo as placas" />
      ) : l.tipo === 'erro' ? (
        <Card className="p-4">
          <Falhou msg={l.msg} tentar={carregar} />
        </Card>
      ) : (
        <>
          {l.velha && (
            <Card className="p-4">
              <Falhou msg={`${l.velha} A tela é a da leitura de antes.`} tentar={carregar} />
            </Card>
          )}
          <OSalao aba={l.v} parte={parte} lojaInicial={lojaInicial} treino={treino} aoReler={carregar} aoGravar={aceitar} />
        </>
      )}
    </div>
  );
}

function OSalao({
  aba,
  parte,
  lojaInicial,
  treino,
  aoReler,
  aoGravar,
}: {
  aba: AbaDoSalao;
  parte: ParteDoSalao;
  lojaInicial: string;
  treino: boolean;
  aoReler: () => void;
  aoGravar: (aba: AbaDoSalao) => void;
}) {
  const ligado = useMemo(() => ({ salao: true, treino }), [treino]);
  const [aberto, setAberto] = useState<Aberto>(null);
  /** O que a loja faz decide também quais cobranças valem: a outra parte lê de novo. */
  const [vez, setVez] = useState(0);
  const titulo = parte === 'cobrancas' ? ID_DAS_COBRANCAS : ID_DO_TITULO;
  const contou = aba.lojas.some((l) => l.contou);
  const contar = (lojaId?: string) => setAberto({ o: 'respostas', lojaId });
  const mudou = () => {
    aoReler();
    setVez((v) => v + 1);
  };
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className={`min-w-0 flex-1 basis-72 space-y-1 text-sm ${texto2}`}>
          <p className="break-words">{DIZ[parte]}</p>
          <p className="break-words">
            {ondeEstao(aba.lojas)}
            {parte === 'cobrancas' && ' · últimos 30 dias'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {aba.podeGravar && contou && (
            <Button type="button" size="sm" variant="outline" onClick={() => contar()}>
              O que a loja faz
            </Button>
          )}
          {aba.lojas.length > 0 && (
            <Button type="button" size="sm" variant="outline" onClick={() => setAberto({ o: 'ajustes' })}>
              Ajustes
            </Button>
          )}
        </div>
      </div>
      {parte === 'placas' ? (
        <PlacasENoites aba={aba} lojaInicial={lojaInicial} aoReler={mudou} aoContar={contar} />
      ) : (
        <CobrancasDaConta lojaInicial={lojaInicial} vez={vez} treino={treino} hojeDe={(id) => hojeDaLoja(aba, id)} />
      )}
      {aberto?.o === 'ajustes' && (
        <GavetaDosAjustes
          lojaInicial={(aba.lojas.find((x) => x.id === lojaInicial) ?? aba.lojas[0]).id}
          ligado={ligado}
          voltarPara={titulo}
          aoSalvo={mudou}
          aoContar={aba.podeGravar ? contar : null}
          aoFechar={() => setAberto(null)}
        />
      )}
      {aberto?.o === 'respostas' && (
        <OQueALojaFaz
          lojas={aba.lojas}
          lojaId={aberto.lojaId}
          voltarPara={titulo}
          aoFechar={() => setAberto(null)}
          aoReler={mudou}
          aoGravar={(nova) => {
            setAberto(null);
            aoGravar(nova);
            setVez((v) => v + 1);
          }}
        />
      )}
    </>
  );
}
