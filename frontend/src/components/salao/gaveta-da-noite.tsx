'use client';

import { useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { BOTAO_DO_PE, Par, Pares, Secao } from '@/components/financeiro/contas/pecas';
import { QuadroDoEnvio } from '@/components/prazos-pessoas/quadro-do-envio';
import { useEnvio } from '@/components/prazos-pessoas/use-envio';
import { BotaoDaLinha, CorpoDaGaveta, Dica, Linha, LINHAS, useGaveta } from '@/components/seguranca-alimentos/pecas';
import { Button, buttonVariants } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Selo } from '@/components/ui/lista';
import { Gaveta } from '@/components/ui/sobreposto';
import type { ApiError } from '@/lib/api';
import { apiSalao } from '@/lib/api-regras-do-salao';
import { fraseDoMandado, type SomNaTela } from '@/lib/curso-e-recados';
import { dasAs, diaInteiro, fraseDoCouvert, plural, quandoComData, tituloDaNoite, topoDaNoite, type GavetaDaNoite as Noite } from '@/lib/regras-do-salao';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { CursoDaPessoa } from './curso-da-pessoa';
import { MandarOQueORegemEscreve } from './mandar-o-recado';
import { MudarOShow } from './marcar-o-show';
import { OSom } from './o-som';
import { AFaixa, ALei, mudouNoMeio } from './pecas';
import { TrocarTurnos } from './trocar-turnos';

// A NOITE DE SHOW: o que falta, quem tem o curso em cada turno, as horas do couvert, do som e da varanda, a lista para quem toma conta dela e a
// reclamação do som. A troca de turno é uma sugestão, com o caminho para Escalas: daqui, ninguém muda de horário.

const CORPO = 'salao-noite';
const LINK_DA_ESCALA = cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'h-auto min-h-10 whitespace-normal');
/** A lista volta a aparecer para quem recebeu duas horas antes de a casa abrir. */
const duasHorasAntes = (abre: string): string => `${String((Number(abre.slice(0, 2)) + 22) % 24).padStart(2, '0')}${abre.slice(2)}`;
type Aberto = { o: 'mudar' | 'porta' | 'troca' | 'desmarcar' | 'lista' } | { o: 'curso'; pessoa: { id: string; nome: string } } | null;

export function GavetaDaNoite({
  id,
  lojaId,
  dia,
  hoje,
  vez,
  sons,
  voltarPara,
  aoFechar,
  aoMudar,
  aoDesmarcar,
  aoAbrirPlaca,
}: {
  id: string;
  lojaId: string;
  dia: string;
  hoje: string;
  /** Muda quando a placa aberta por cima ganhou uma foto: a noite confere de novo o que falta. */
  vez: number;
  /** As reclamações do som desta noite. */
  sons: readonly SomNaTela[];
  voltarPara: string;
  aoFechar: () => void;
  aoMudar: () => void;
  /** A noite saiu da lista: a gaveta fecha, e a aba lê de novo. */
  aoDesmarcar: () => void;
  aoAbrirPlaca: (placa: string, nome: string) => void;
}) {
  const { estado, g, carregar, trocar } = useGaveta(() => apiSalao.noite(id, lojaId), 'Não consegui abrir esta noite agora. O show continua marcado.');
  const lida = useRef(vez);
  useEffect(() => {
    if (lida.current === vez) return;
    lida.current = vez;
    carregar();
  }, [vez, carregar]);
  const [aberto, setAberto] = useState<Aberto>(null);
  const fechar = () => setAberto(null);
  const gravou = (frase: string) => (nova: Noite) => {
    fechar();
    toast.success(frase);
    trocar(nova);
    aoMudar();
  };
  const reler = () => {
    carregar();
    aoMudar();
  };
  const mudou = (e: ApiError) => mudouNoMeio(e, { aoFechar: fechar, reler });
  const jaChegou = !!g && g.dia <= g.hoje;

  return (
    <>
      <Gaveta
        titulo={tituloDaNoite(dia, hoje)}
        aoFechar={aoFechar}
        fecharNoFundo
        voltarPara={voltarPara}
        rodape={
          <>
            <Button type="button" variant="outline" onClick={aoFechar}>
              Fechar
            </Button>
            {g?.podeGravar && (
              <>
                <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => setAberto({ o: 'desmarcar' })}>
                  {jaChegou ? 'Não teve show' : 'Desmarcar'}
                </Button>
                <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => setAberto({ o: 'mudar' })}>
                  Mudar
                </Button>
              </>
            )}
          </>
        }
      >
        <CorpoDaGaveta estado={estado} lendo="Abrindo a noite do show" tentar={carregar}>
          {(n) => (
            <div id={CORPO} tabIndex={-1} className="space-y-4 focus:outline-none">
              <p className="break-words text-sm">
                {n.loja}, {quandoComData(n.dia, n.hoje).toLowerCase()}
              </p>
              <AFaixa faixa={topoDaNoite(n)} />
              {!n.passou && n.faltam.length > 0 && (
                <Secao titulo="O que falta">
                  <ul className={LINHAS}>
                    {n.faltam.map((f) => (
                      <Linha key={f.tipo} titulo={f.nome} detalhe={f.porque}>
                        {f.tipo === 'couvert' && <BotaoDaLinha rotulo="Ver a placa" de={f.nome} tom="default" aoClicar={() => aoAbrirPlaca('couvert', 'Valor do couvert')} />}
                        {f.tipo === 'curso' &&
                          (n.troca ? (
                            <BotaoDaLinha rotulo="Ver a troca" de={f.nome} aoClicar={() => setAberto({ o: 'troca' })} />
                          ) : (
                            <Link href="/escala" className={LINK_DA_ESCALA}>
                              Abrir Escalas
                            </Link>
                          ))}
                        {f.tipo === 'porta' && n.podeGravar && <BotaoDaLinha rotulo="Escolher" de={f.nome} aoClicar={() => setAberto({ o: 'porta' })} />}
                      </Linha>
                    ))}
                  </ul>
                </Secao>
              )}
              {n.curso && <QuemEstaTreinado n={n} aoAbrir={(pessoa) => setAberto({ o: 'curso', pessoa })} />}
              <Secao titulo="Os horários">
                <Pares>
                  <Par rotulo="Aberto">{comMaiuscula(dasAs(n.abre, n.fecha))}</Par>
                  <Par rotulo="Música">{comMaiuscula(dasAs(n.tocaDe, n.tocaAte))}</Par>
                  <Par rotulo="Couvert">{n.couvert === null ? fraseDoCouvert(null) : `${fraseDoCouvert(n.couvert)}, só ${dasAs(n.tocaDe, n.tocaAte)}`}</Par>
                  <Par rotulo="Baixar o som">{n.baixarSom}, o combinado da loja</Par>
                  {n.varanda && (
                    <Par rotulo="Recolher a varanda">
                      {n.varanda.recolher}
                      {n.varanda.lei && <span className="block text-xs text-secondary-foreground">{n.varanda.lei}</span>}
                    </Par>
                  )}
                </Pares>
              </Secao>
              <Secao titulo="Quem conta na porta">
                <ul className={LINHAS}>
                  <Linha titulo={n.naPorta?.nome ?? 'Ninguém escolhido'} detalhe={n.lotacao ? `A licença permite ${plural(n.lotacao, 'pessoa', 'pessoas')}` : 'Diga a lotação da licença em "O que a loja faz"'}>
                    {n.podeGravar && !n.passou && n.naPorta && <BotaoDaLinha rotulo="Trocar" de="quem conta na porta" aoClicar={() => setAberto({ o: 'porta' })} />}
                  </Linha>
                </ul>
              </Secao>
              {(n.lista || (n.podeGravar && !n.passou)) && (
                <Secao titulo="A lista da noite">
                  <ul className={LINHAS}>
                    <Linha titulo={n.lista ? fraseDoMandado(n.lista, n.hoje) : 'Ninguém recebeu ainda'} detalhe="O que falta e o que cuidar durante o show, para quem vai tomar conta da noite.">
                      {n.podeGravar && !n.passou && n.podem.length > 0 && <BotaoDaLinha rotulo={n.lista ? 'Mandar de novo' : 'Mandar a lista'} de="da noite" aoClicar={() => setAberto({ o: 'lista' })} />}
                    </Linha>
                  </ul>
                </Secao>
              )}
              <Secao titulo="Se alguém reclamar do barulho">
                <OSom
                  sons={sons}
                  lojas={jaChegou && !n.passou ? [{ id: n.lojaId, nome: n.loja }] : []}
                  hojeDe={() => n.hoje}
                  baixarSom={n.baixarSom}
                  podeGravar={n.podeGravar}
                  voltarPara={CORPO}
                  aoMudar={aoMudar}
                />
              </Secao>
            </div>
          )}
        </CorpoDaGaveta>
      </Gaveta>
      {g && aberto?.o === 'mudar' && <MudarOShow g={g} voltarPara={CORPO} aoFechar={fechar} aoGravar={gravou('Guardado.')} aoErro={mudou} />}
      {g && aberto?.o === 'porta' && <QuemContaNaPorta g={g} aoFechar={fechar} aoGravar={gravou('Guardado.')} aoErro={mudou} />}
      {g?.troca && aberto?.o === 'troca' && <TrocarTurnos troca={g.troca} voltarPara={CORPO} aoFechar={fechar} />}
      {g && aberto?.o === 'lista' && (
        <MandarOQueORegemEscreve
          titulo="Mandar a lista"
          tipo="lista"
          lojaId={g.lojaId}
          noiteId={g.id}
          equipe={g.podem.map((p) => ({ id: p.id, nome: p.nome, apoio: p.naNoite ? 'na escala desta noite' : '' }))}
          depois={g.dia > g.hoje ? `Aparece de novo às ${duasHorasAntes(g.abre)} do dia do show.` : undefined}
          voltarPara={CORPO}
          aoFechar={fechar}
          aoErro={mudou}
          aoMandar={() => {
            fechar();
            reler();
          }}
        />
      )}
      {g && aberto?.o === 'desmarcar' && (
        <Desmarcar
          g={g}
          naoTeve={jaChegou}
          aoFechar={fechar}
          aoErro={mudou}
          aoGravar={() => {
            toast.success(jaChegou ? 'Anotado: não teve show.' : 'Show desmarcado.');
            aoDesmarcar();
          }}
        />
      )}
      {g && aberto?.o === 'curso' && <CursoDaPessoa pessoa={aberto.pessoa} lojaId={g.lojaId} hoje={g.hoje} voltarPara={CORPO} aoFechar={fechar} aoMudar={reler} />}
    </>
  );
}
const comMaiuscula = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);

function QuemEstaTreinado({ n, aoAbrir }: { n: Noite; aoAbrir: (pessoa: { id: string; nome: string }) => void }) {
  return (
    <Secao titulo="Quem está treinado">
      {n.turnos.length === 0 ? (
        <Dica>
          Ninguém está na escala desta noite ainda.{' '}
          <Link href="/escala" className="font-semibold underline underline-offset-2">
            Abrir Escalas
          </Link>
        </Dica>
      ) : (
        n.turnos.map((t) => (
          <div key={t.horas} className="space-y-1">
            <h4 className="text-sm font-bold">{t.horas}</h4>
            <ul className={LINHAS}>
              {t.quem.map((p) => (
                <Linha key={p.id} titulo={p.nome} detalhe={p.vence ? `Curso até ${diaInteiro(p.vence)}` : 'Sem o curso anotado'}>
                  <Selo tom={p.comOCurso ? 'ok' : 'aviso'}>{p.comOCurso ? 'Com o curso' : 'Sem o curso'}</Selo>
                  <BotaoDaLinha rotulo="O curso" de={p.nome} aoClicar={() => aoAbrir({ id: p.id, nome: p.nome })} />
                </Linha>
              ))}
            </ul>
          </div>
        ))
      )}
      {n.curso === 'conferindo' ? <Dica>A DMS está conferindo a regra deste curso. Por enquanto, ele não conta como falta.</Dica> : n.curso && <ALei regra={n.curso} />}
    </Secao>
  );
}

type DoDialogo = { g: Noite; aoFechar: () => void; aoErro: (e: ApiError) => boolean };

function QuemContaNaPorta({ g, aoFechar, aoGravar, aoErro }: DoDialogo & { aoGravar: (n: Noite) => void }) {
  const id = useId();
  const envio = useEnvio();
  const [pessoa, setPessoa] = useState(g.naPorta?.id ?? '');
  // Quem já saiu da loja continua anotado, e não está na lista: sem esta linha, o seletor mostraria outra pessoa como a escolhida.
  const foraDaLista = g.naPorta && !g.podem.some((p) => p.id === g.naPorta!.id) ? g.naPorta : null;
  const mudou = pessoa !== (g.naPorta?.id ?? '');
  const enviar = () => {
    if (!mudou) return;
    const corpo = { lojaId: g.lojaId, pessoaId: pessoa || null, versao: g.versao };
    void envio.mandar(corpo, () => apiSalao.naPorta(g.id, corpo), aoGravar, aoErro);
  };
  return (
    <QuadroDoEnvio titulo="Quem conta na porta" confirmar="Escolher" pronto={mudou} voltarPara={CORPO} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      <div className="space-y-1">
        <Label htmlFor={`${id}-pessoa`}>Pessoa</Label>
        <Select id={`${id}-pessoa`} value={pessoa} onChange={(e) => setPessoa(e.target.value)} data-foco-inicial>
          <option value="">Ninguém ainda</option>
          {foraDaLista && <option value={foraDaLista.id}>{foraDaLista.nome}</option>}
          {g.podem.map((p) => (
            <option key={p.id} value={p.id}>
              {p.nome}
              {p.naNoite ? ', na escala desta noite' : ''}
            </option>
          ))}
        </Select>
      </div>
      <Dica>
        O Regem não conta quem entra. A pessoa anota de hora em hora{g.lotacao ? ` e avisa você perto de ${g.lotacao.toLocaleString('pt-BR')}` : ''}. Combine com ela, ou mande a lista da noite: o nome vai nela.
      </Dica>
    </QuadroDoEnvio>
  );
}

function Desmarcar({ g, naoTeve, aoFechar, aoGravar, aoErro }: DoDialogo & { naoTeve: boolean; aoGravar: () => void }) {
  const envio = useEnvio();
  const corpo = { lojaId: g.lojaId, naoTeve, versao: g.versao };
  return (
    <QuadroDoEnvio
      titulo={naoTeve ? 'Não teve show' : 'Desmarcar o show'}
      confirmar={naoTeve ? 'Não teve show' : 'Desmarcar'}
      pronto
      perigo
      voltarPara={CORPO}
      envio={envio}
      aoFechar={aoFechar}
      aoEnviar={() => void envio.mandar(corpo, () => apiSalao.desmarcar(g.id, corpo), aoGravar, aoErro)}
    >
      <p className="break-words">
        {naoTeve
          ? 'O show estava marcado e não aconteceu. As contas dessa noite com couvert passam a aparecer em "Cobranças da conta", para você decidir.'
          : 'A noite sai da lista. Se o couvert for cobrado nesse dia, quem lança vê o aviso.'}
      </p>
    </QuadroDoEnvio>
  );
}
