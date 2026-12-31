'use client';

import { useState } from 'react';
import { apiVagasEmOrdem } from '@/lib/api-vagas-em-ordem';
import { lojasDaTela, nomeDaVaga, type FichaNaTela, type HorarioNaTela, type Lugar, type TelaDasVagas } from '@/lib/vagas-em-ordem';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { BOTAO_DO_PE } from '@/components/financeiro/contas/pecas';
import { Dica } from '@/components/marketing/teto/pecas';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { FiltroSelect, texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Dialogo } from '@/components/ui/sobreposto';
import { GavetaAvisarBanco } from '@/components/vagas/loja/gaveta-avisar-banco';
import { GavetaDosAjustesDasVagas } from './ajustes-das-vagas';
import { ConvidarParaAEntrevista } from './convidar';
import { GavetaDaFicha, ID_DA_GAVETA } from './gaveta-da-ficha';
import { AbrirHorarios, TirarHorario } from './horarios';
import { ID_DA_LISTA, ListaDasFichas } from './lista-das-fichas';
import { AVaga, OQueFalta, OndeAVagaEsta, OndeDesistem, OsHorarios } from './quadros';
import { AbrirVaga, AvisarOBanco, FecharVaga, MudarVaga, OTextoDaVaga } from './vaga';

// PESSOAS › CANDIDATOS › VAGAS ABERTAS (protótipo `mockups/regem-campanhas-e-vagas.html`, vista "As vagas"; fase CV4, mig 664): a vaga com o horário, as
// fichas na ordem para olhar com o porquê, o convite e os horários de entrevista. O gerente vê a loja dele; o presidente, todas, e é quem gasta e ajusta.

const TOPO = 'vagas-em-ordem-parte';

type Aberto =
  | { qual: 'convidar' | 'mudar' | 'fechar' | 'banco' | 'ajustes' | 'menos' }
  | { qual: 'horarios'; daFicha: boolean }
  | { qual: 'tirar'; horario: HorarioNaTela }
  | { qual: 'abrir'; inicial: { lojaId: string; funcao: string } | null }
  | { qual: 'texto'; lugar: { codigo: Lugar; nome: string } }
  | { qual: 'lista_do_banco'; funcao: string };

type DaPagina = { nomesDasFuncoes: Record<string, string>; aoVerAPagina: () => void };

export function AbaDasVagas(pagina: DaPagina) {
  const { l, carregar } = useLeitura(apiVagasEmOrdem.tela, 0, 'Não consegui ler as fichas agora. Nada se perdeu.');
  if (l.tipo === 'lendo')
    return (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          Carregando as vagas
        </p>
        <SkeletonList rows={4} />
      </div>
    );
  if (l.tipo === 'erro')
    return (
      <Card className="p-4">
        <Falhou msg={l.msg} tentar={carregar} />
      </Card>
    );
  return (
    <div id={TOPO} tabIndex={-1} className="space-y-4 outline-none">
      {l.velha && (
        <Card className="p-4">
          <Falhou msg={`${l.velha} A tela é a da leitura de antes.`} tentar={carregar} />
        </Card>
      )}
      <AsVagas t={l.v} aoReler={carregar} pagina={pagina} />
    </div>
  );
}

function AsVagas({ t, aoReler, pagina }: { t: TelaDasVagas; aoReler: () => void; pagina: DaPagina }) {
  const [escolhida, setEscolhida] = useState('');
  const [ficha, setFicha] = useState<FichaNaTela | null>(null);
  const [aberto, setAberto] = useState<Aberto | null>(null);
  const vaga = t.vagas.find((v) => v.id === escolhida) ?? t.vagas[0] ?? null;
  const daFicha = ficha && t.vagas.find((v) => v.id === ficha.vagaId);
  const fechar = () => setAberto(null);
  const feito = () => {
    fechar();
    aoReler();
  };
  const verAPagina = () => {
    fechar();
    pagina.aoVerAPagina();
  };
  const comum = { aoFechar: fechar, aoFeito: feito, aoReler: feito, voltarPara: TOPO };
  // Os horários são da loja, não da vaga: abertos de dentro da ficha, valem para a loja dela.
  const lojaDosHorarios = aberto?.qual === 'horarios' && aberto.daFicha ? daFicha : vaga;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className={`min-w-0 break-words text-sm ${texto2}`}>{lojasDaTela(t)}</p>
        <div className="flex flex-wrap gap-2">
          {(t.vagas.length > 0 || t.semHorario.length > 0) && (
            <Button type="button" size="sm" variant="outline" className={BOTAO_DO_PE} onClick={() => setAberto({ qual: 'abrir', inicial: null })}>
              Abrir uma vaga
            </Button>
          )}
          {t.presidente && (
            <Button type="button" size="sm" variant="outline" className={BOTAO_DO_PE} onClick={() => setAberto({ qual: 'ajustes' })}>
              Ajustes
            </Button>
          )}
        </div>
      </div>
      <OQueFalta t={t} aoAbrir={() => setAberto({ qual: 'abrir', inicial: null })} aoCompletar={(f) => setAberto({ qual: 'abrir', inicial: { lojaId: f.lojaId, funcao: f.funcao } })} aoVerAPagina={verAPagina} />
      {vaga && (
        <>
          {t.vagas.length > 1 && (
            <div className="max-w-sm">
              <FiltroSelect id="vagas-em-ordem-qual" rotulo="A vaga" opcoes={t.vagas.map((v) => ({ v: v.id, rotulo: nomeDaVaga(v) }))} valor={vaga.id} aoMudar={setEscolhida} />
            </div>
          )}
          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
            <AVaga v={vaga} aoConvidar={() => setAberto({ qual: 'convidar' })} aoMudar={() => setAberto({ qual: 'mudar' })} aoFechar={() => setAberto({ qual: 'fechar' })} />
            <OsHorarios
              horarios={t.horarios.filter((h) => h.lojaId === vaga.lojaId)}
              aoAbrir={() => setAberto({ qual: 'horarios', daFicha: false })}
              aoTirar={(horario) => setAberto({ qual: 'tirar', horario })}
            />
            <OndeAVagaEsta v={vaga} presidente={t.presidente} aoCopiar={(lugar) => setAberto({ qual: 'texto', lugar })} aoAvisar={() => setAberto({ qual: 'banco' })} />
            <OndeDesistem t={t} aoVer={() => setAberto({ qual: 'menos' })} />
          </div>
          <ListaDasFichas t={t} aoAbrir={setFicha} />
        </>
      )}

      {ficha && daFicha && (
        <GavetaDaFicha
          key={`${ficha.vagaId}-${ficha.id}`}
          ficha={ficha}
          vaga={daFicha}
          nomesDasFuncoes={pagina.nomesDasFuncoes}
          aoFechar={() => setFicha(null)}
          aoMudou={aoReler}
          aoAbrirHorarios={() => setAberto({ qual: 'horarios', daFicha: true })}
        />
      )}

      {vaga && aberto?.qual === 'convidar' && <ConvidarParaAEntrevista {...comum} vaga={vaga} quem={vaga.chamar} aoAbrirHorarios={() => setAberto({ qual: 'horarios', daFicha: false })} />}
      {vaga && aberto?.qual === 'mudar' && <MudarVaga {...comum} vaga={vaga} />}
      {vaga && aberto?.qual === 'fechar' && <FecharVaga {...comum} t={t} vaga={vaga} />}
      {vaga && aberto?.qual === 'texto' && <OTextoDaVaga {...comum} vaga={vaga} lugar={aberto.lugar} />}
      {vaga && aberto?.qual === 'banco' && <AvisarOBanco {...comum} vaga={vaga} aoVerALista={() => setAberto({ qual: 'lista_do_banco', funcao: vaga.funcao })} />}
      {aberto?.qual === 'lista_do_banco' && <GavetaAvisarBanco funcaoInicial={aberto.funcao} aoFechar={feito} aoMudar={aoReler} />}
      {aberto?.qual === 'abrir' && <AbrirVaga {...comum} t={t} inicial={aberto.inicial} aoVerAPagina={verAPagina} />}
      {lojaDosHorarios && aberto?.qual === 'horarios' && (
        <AbrirHorarios {...comum} loja={{ id: lojaDosHorarios.lojaId, nome: lojaDosHorarios.loja }} hoje={t.hoje} voltarPara={aberto.daFicha ? ID_DA_GAVETA : TOPO} />
      )}
      {aberto?.qual === 'tirar' && <TirarHorario {...comum} horario={aberto.horario} />}
      {aberto?.qual === 'ajustes' && <GavetaDosAjustesDasVagas ajustes={t.ajustes} aoSalvo={aoReler} aoReler={feito} aoFechar={fechar} voltarPara={ID_DA_LISTA} />}
      {aberto?.qual === 'menos' && <PerguntarMenos aoFechar={fechar} />}
    </>
  );
}

/** O que já mudou na conversa. As perguntas saíram quando a peça foi ligada: não há o que confirmar aqui. */
function PerguntarMenos({ aoFechar }: { aoFechar: () => void }) {
  return (
    <Dialogo
      titulo="A conversa pergunta menos"
      aoFechar={aoFechar}
      voltarPara={TOPO}
      rodape={
        <Button type="button" className={BOTAO_DO_PE} data-foco-inicial onClick={aoFechar}>
          Entendi
        </Button>
      }
    >
      <div className="space-y-3 text-sm">
        <p>Cinco das 16 perguntas eram sobre a condução: bairro, tempo, quantas conduções, quanto gasta e como volta.</p>
        <p>Elas só servem para o vale-transporte. Agora a pessoa responde na admissão, depois de contratada, e a conversa tem 11 perguntas.</p>
        <Dica>Os números do quadro ainda contam as conversas de antes, por até 30 dias. Essas respostas nunca contaram na ordem, porque dizem onde a pessoa mora.</Dica>
      </div>
    </Dialogo>
  );
}
