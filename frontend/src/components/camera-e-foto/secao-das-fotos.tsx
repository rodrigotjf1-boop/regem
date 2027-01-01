'use client';

import { useCallback, useState } from 'react';
import Link from 'next/link';
import { Falhou } from '@/components/financeiro/contas/leitura';
import { Faixa } from '@/components/financeiro/contas/pecas';
import { Carregando, DE_NOVO_MS, useTela } from '@/components/manutencao/pecas';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { texto2 } from '@/components/ui/lista';
import type { ApiError } from '@/lib/api';
import { apiFotos } from '@/lib/api-padrao-por-foto';
import type { AbaDasFotos, FeitoNasFotos, PedeVoce } from '@/lib/padrao-por-foto';
import { toast } from '@/lib/toast';
import { AjustesDasFotosEmGaveta } from './ajustes-das-fotos';
import { AsFotosCertas } from './as-fotos-certas';
import { GavetaDaFoto, PedirOutra } from './gaveta-da-foto';
import { GuardarACerta, MandarACerta } from './guardar-a-certa';
import { AsFotos } from './lista-das-fotos';
import { ID_DAS_FOTOS, mudouNaFoto, useRelerComOFoco } from './pecas';
import { AsFotosDoMes, OQuePedeVoce, SemanaASemana } from './quadros-das-fotos';

// CHECKLIST & REGISTROS › FOTOS (protótipo `mockups/regem-camera-e-foto.html`, OL-9 a OL-12; mig 654, só na nuvem, desligada de fábrica): a foto que
// a equipe já tira na tarefa, ao lado da foto certa da casa. O presidente vê todas as lojas; o gerente, a dele.

type Aberto = { o: 'foto'; id: string; lojaId: string; nome: string } | { o: 'pede'; p: PedeVoce } | { o: 'nova' } | { o: 'certas' } | { o: 'ajustes' } | null;

export function SecaoDasFotos({ lojaInicial }: { lojaInicial: string }) {
  const { l, carregar } = useTela(apiFotos.aba, 0, 'Não consegui ler as fotos agora. Elas continuam guardadas no checklist.', DE_NOVO_MS);
  const [aberto, setAberto] = useState<Aberto>(null);
  const fechar = useCallback(() => setAberto(null), []);
  const relerDaAcao = useRelerComOFoco(l.tipo === 'ok' ? l.v : null, ID_DAS_FOTOS, carregar);
  if (l.tipo === 'lendo') return <Carregando texto="Lendo as fotos" />;
  if (l.tipo === 'erro')
    return (
      <Card className="p-4">
        <Falhou msg={l.msg} tentar={carregar} />
      </Card>
    );
  const aba = l.v;
  const gravou = (r: FeitoNasFotos) => {
    fechar();
    toast.success(r.feito);
    relerDaAcao();
  };
  const doQuadro = { voltarPara: ID_DAS_FOTOS, aoFechar: fechar, aoGravar: gravou, aoErro: (e: ApiError) => mudouNaFoto(e, { aoFechar: fechar, reler: relerDaAcao }) };
  const daVez = aba.lojas.find((x) => x.id === lojaInicial) ?? aba.lojas[0];
  const nova = aba.podeGravar ? () => setAberto({ o: 'nova' }) : null;
  const certaDe = (p: PedeVoce) => (p.faz === 'mandar' ? aba.certas.find((c) => c.id === p.id) : undefined);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className={`min-w-0 flex-1 basis-72 break-words text-sm ${texto2}`}>A foto que a equipe já tira no checklist, ao lado da foto certa da casa.</p>
        <div className="flex flex-wrap gap-2">
          {aba.certas.length > 0 && (
            <Button type="button" size="sm" variant="outline" onClick={() => setAberto({ o: 'certas' })}>
              As fotos certas
            </Button>
          )}
          <Button type="button" size="sm" variant="outline" onClick={() => setAberto({ o: 'ajustes' })}>
            Ajustes
          </Button>
        </div>
      </div>
      {l.velha && (
        <Card className="p-4">
          <Falhou msg={`${l.velha} O que está aqui é da leitura de antes.`} tentar={carregar} />
        </Card>
      )}
      <ComoEstaALeitura aba={aba} />
      {!aba.certas.length && !aba.fotos.length ? (
        <Card className="space-y-3 p-8 text-center text-sm">
          <h2 id={ID_DAS_FOTOS} tabIndex={-1} className="font-display text-lg font-bold outline-none">
            Ainda não tem foto certa
          </h2>
          <p className="break-words">Tire a foto do prato, da vitrine ou da bancada do jeito que você quer. Depois, marque até 5 pontos para conferir.</p>
          {nova && (
            <Button type="button" onClick={nova}>
              Tirar a primeira
            </Button>
          )}
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
            <OQuePedeVoce pede={aba.pede} podeGravar={aba.podeGravar} aoFazer={(p) => setAberto({ o: 'pede', p })} />
            <div className="min-w-0 space-y-4 empty:hidden">
              {aba.semanas.length > 0 && <SemanaASemana semanas={aba.semanas} />}
              {aba.mes && <AsFotosDoMes mes={aba.mes} quando={aba.ajustes.quandoAcabando} />}
            </div>
          </div>
          <AsFotos fotos={aba.fotos} lojas={aba.lojas} lojaInicial={lojaInicial} aoAbrir={(f) => setAberto({ o: 'foto', id: f.id, lojaId: f.lojaId, nome: f.nome })} aoCriar={nova} />
        </>
      )}

      {aberto?.o === 'foto' && (
        <GavetaDaFoto key={aberto.id} id={aberto.id} lojaId={aberto.lojaId} nome={aberto.nome} lojas={aba.lojas} hoje={aba.hoje} podeGravar={aba.podeGravar} voltarPara={ID_DAS_FOTOS} aoFechar={fechar} aoMudar={carregar} />
      )}
      {aberto?.o === 'pede' && <Resolver p={aberto.p} certa={certaDe(aberto.p)} antesDoTurno={aba.lojas.find((x) => x.id === aberto.p.lojaId)?.antesDoTurno ?? null} doQuadro={doQuadro} />}
      {aberto?.o === 'nova' && daVez && <GuardarACerta lojas={aba.lojas} lojaInicial={daVez.id} certa={null} {...doQuadro} />}
      {aberto?.o === 'certas' && <AsFotosCertas aba={aba} voltarPara={ID_DAS_FOTOS} aoFechar={fechar} aoMudar={carregar} aoCriar={nova} />}
      {aberto?.o === 'ajustes' && <AjustesDasFotosEmGaveta voltarPara={ID_DAS_FOTOS} aoFechar={fechar} aoSalvo={carregar} />}
    </div>
  );
}

type DoQuadro = Pick<React.ComponentProps<typeof PedirOutra>, 'voltarPara' | 'aoFechar' | 'aoGravar' | 'aoErro'>;
/** O botão do quadro "O que pede você": o mesmo diálogo da gaveta. A certa que saiu enquanto a tela relia não abre nada. */
function Resolver({ p, certa, antesDoTurno, doQuadro }: { p: PedeVoce; certa: AbaDasFotos['certas'][number] | undefined; antesDoTurno: string | null; doQuadro: DoQuadro }) {
  if (p.faz === 'outra') return <PedirOutra f={p} {...doQuadro} />;
  return certa ? <MandarACerta certa={certa} faltam={p.faltam} antesDoTurno={antesDoTurno} {...doQuadro} /> : null;
}

/** O que impede a comparação, com o que fazer. */
function ComoEstaALeitura({ aba }: { aba: AbaDasFotos }) {
  if (!aba.ajustes.compararFoto)
    return (
      <Faixa tom="info" titulo="A comparação está desligada">
        As fotos continuam no checklist, sem ser comparadas. Para voltar, abra os Ajustes.
      </Faixa>
    );
  if (!aba.certas.length) return null;
  if (aba.leitura === 'sem_ligacao')
    return (
      <Faixa tom="aviso" titulo="As fotos ainda não são comparadas">
        A leitura usa o DMS Graph.{' '}
        {aba.ajustes.podeMudar ? (
          <>
            Ligue em{' '}
            <Link href="/delivery/configuracoes?aba=integracoes" className="font-semibold underline underline-offset-2">
              Delivery › Configurações › Integrações
            </Link>
            .
          </>
        ) : (
          'Quem liga é o presidente, em Delivery › Configurações › Integrações.'
        )}
      </Faixa>
    );
  if (aba.leitura === 'nao_chegou')
    return (
      <Faixa tom="aviso" titulo="A leitura ainda não chegou aqui">
        As fotos esperam por ela. A foto repetida já é vista, antes de a tarefa fechar.
      </Faixa>
    );
  return null;
}
