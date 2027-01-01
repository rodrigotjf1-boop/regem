'use client';

import { useCallback, useState } from 'react';
import { Falhou } from '@/components/financeiro/contas/leitura';
import { Faixa } from '@/components/financeiro/contas/pecas';
import { Carregando, DE_NOVO_MS, useTela } from '@/components/manutencao/pecas';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { texto2 } from '@/components/ui/lista';
import type { ApiError } from '@/lib/api';
import { apiCaixa } from '@/lib/api-caixa-conferido';
import { ondeSeLe, quemEntrouDepois, type CasoNaLista } from '@/lib/caixa-conferido';
import { paraVerORecorte } from '@/lib/recorte-do-caixa';
import { toast } from '@/lib/toast';
import { AjustesDoCaixaEmGaveta } from './ajustes-do-caixa';
import { AntesDeLigar, Ligar, OAvisoAEquipe, ORelatorioDeImpacto, type OQueLigar } from './antes-de-ligar';
import { GavetaDoCaso } from './gaveta-do-caso';
import { OsTurnosQueFugiram } from './lista-dos-casos';
import { ParaVerORecorte } from './para-ver-o-recorte';
import { mudouNoCaixa, useRelerComOFoco } from './pecas';
import { NosUltimosTrintaDias, OQuePedeVoce } from './quadros-do-caixa';
import { useCasoDoEndereco } from './use-caso-do-endereco';

// RELATÓRIOS › CANCELAMENTOS DE ITENS › CAIXA E CÂMERA (protótipo `mockups/regem-camera-e-foto.html`, OL-1 a OL-8; mig 654, só na nuvem, desligada de
// fábrica): os turnos que fugiram do comum, já sem o que o próprio caixa explica, e o recorte do balcão na hora de cada um. Só o presidente vê, e quem
// confere é o servidor.

const ALTO = 'caixa-alto';
type Aberto = { o: 'caso'; caso: CasoNaLista } | { o: 'ajustes' } | { o: OQueLigar } | null;

export function SecaoDoCaixa() {
  const { l, carregar } = useTela(apiCaixa.aba, 0, 'Não consegui conferir o caixa agora. Os cancelamentos continuam em Relatórios.', DE_NOVO_MS);
  const [aberto, setAberto] = useState<Aberto>(null);
  const fechar = useCallback(() => setAberto(null), []);
  const abrir = useCallback((caso: CasoNaLista) => setAberto({ o: 'caso', caso }), []);
  const naoAchei = useCasoDoEndereco(l.tipo === 'ok' ? l.v.casos : null, abrir);
  const relerDaAcao = useRelerComOFoco(l.tipo === 'ok' ? l.v : null, ALTO, carregar);
  if (l.tipo === 'lendo') return <Carregando texto="Lendo o caixa" />;
  if (l.tipo === 'erro')
    return (
      <Card className="p-4">
        <Falhou msg={l.msg} tentar={carregar} />
      </Card>
    );
  const { ligar, casos, trinta } = l.v;
  const doQuadro = {
    voltarPara: ALTO,
    aoFechar: fechar,
    aoGravar: (feito: string) => {
      fechar();
      toast.success(feito);
      relerDaAcao();
    },
    aoErro: (e: ApiError) => mudouNoCaixa(e, { aoFechar: fechar, reler: relerDaAcao }),
  };
  const semLer = quemEntrouDepois(ligar);
  // O aviso que só fala em pedir também aparece: é ali que se publica o que deixa o recorte nascer com o caso.
  const faltaParaORecorte = paraVerORecorte(ligar.recorte, !!ligar.ciencia.titulo).some((p) => !p.pronta || p.como);
  const recorte = <ParaVerORecorte l={ligar} aoTrocarOAviso={() => setAberto({ o: 'ciencia' })} />;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p id={ALTO} tabIndex={-1} className={`min-w-0 flex-1 basis-72 break-words text-sm outline-none ${texto2}`}>
          O que fugiu do comum no caixa, já sem o que o próprio caixa explica.
        </p>
        <Button type="button" size="sm" variant="outline" onClick={() => setAberto({ o: 'ajustes' })}>
          Ajustes
        </Button>
      </div>
      {l.velha && (
        <Card className="p-4">
          <Falhou msg={`${l.velha} O que está aqui é da leitura de antes.`} tentar={carregar} />
        </Card>
      )}
      {naoAchei && (
        <Faixa tom="aviso" titulo="Este turno não está nesta lista">
          Ela mostra o que falta olhar e os últimos 30 dias da loja escolhida no alto da tela. Se ele é de outra loja, troque a loja.
        </Faixa>
      )}
      <Faixa tom="info" titulo="Só o presidente vê esta parte">
        O gerente também fica no caixa. Por isso os casos não aparecem para ele.
      </Faixa>
      {semLer && (
        <Faixa tom="aviso" titulo={semLer}>
          <span className="block break-words">A conferência continua. {ligar.ciencia.titulo && ondeSeLe(ligar.ciencia.titulo)}</span>
          {!ligar.ciencia.titulo && (
            <Button type="button" size="sm" variant="outline" className="mt-2" onClick={() => setAberto({ o: 'ciencia' })}>
              Escrever o aviso
            </Button>
          )}
        </Faixa>
      )}
      {!ligar.ligado && (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
          <AntesDeLigar l={ligar} aoAbrir={(o) => setAberto({ o })} />
          {recorte}
        </div>
      )}
      {casos.length > 0 ? (
        <>
          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
            <OQuePedeVoce casos={casos} aoAbrir={abrir} />
            <NosUltimosTrintaDias t={trinta} />
          </div>
          <OsTurnosQueFugiram casos={casos} aoAbrir={abrir} />
        </>
      ) : (
        ligar.ligado && (
          <Card className="space-y-2 p-8 text-center text-sm">
            <h2 className="font-display text-lg font-bold">Nada fora do comum nos últimos 30 dias</h2>
            <p className="break-words">Nenhum turno passou do triplo do comum. O caixa com menos de 4 turnos no mesmo dia da semana ainda não entra na conta.</p>
          </Card>
        )
      )}
      {ligar.ligado && faltaParaORecorte && recorte}

      {aberto?.o === 'caso' && <GavetaDoCaso key={aberto.caso.id} caso={aberto.caso} voltarPara={ALTO} aoFechar={fechar} aoMudar={carregar} />}
      {aberto?.o === 'ajustes' && <AjustesDoCaixaEmGaveta l={ligar} voltarPara={ALTO} aoFechar={fechar} aoSalvo={carregar} />}
      {aberto?.o === 'ciencia' && <OAvisoAEquipe {...doQuadro} />}
      {aberto?.o === 'impacto' && <ORelatorioDeImpacto {...doQuadro} />}
      {aberto?.o === 'ligar' && <Ligar l={ligar} {...doQuadro} />}
    </div>
  );
}
