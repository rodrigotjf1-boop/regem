'use client';

import { quantos } from '@/lib/conciliacao';
import { faltaChamar, fichas, haDias, larguraDoPasso, nomeDaVaga, pessoas, quemEstaPronto, semAPagina, type HorarioNaTela, type Lugar, type TelaDasVagas, type VagaNaTela } from '@/lib/vagas-em-ordem';
import { Bloco } from '@/components/conciliacao/quadro';
import { BOTAO_DO_PE, Faixa, Par, Pares } from '@/components/financeiro/contas/pecas';
import { Dica } from '@/components/marketing/teto/pecas';
import { Button } from '@/components/ui/button';
import { Selo } from '@/components/ui/lista';

// OS QUADROS do alto da parte "Vagas abertas": a vaga, os horários de entrevista, onde ela está e onde as pessoas desistem.

/** Uma linha dos quadros: o que é, o apoio e o que dá para fazer com ela. */
function Linha({ titulo, apoio, children }: { titulo: string; apoio?: string; children?: React.ReactNode }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2 text-sm first:pt-0 last:pb-0">
      <span className="min-w-0 flex-1 basis-40">
        <b className="block break-words">{titulo}</b>
        {apoio && <span className="block break-words">{apoio}</span>}
      </span>
      {children}
    </li>
  );
}
const Botao = ({ rotulo, nome, principal = false, aoClicar }: { rotulo: string; /** De quem é, para quem ouve a tela. */ nome?: string; principal?: boolean; aoClicar: () => void }) => (
  <Button type="button" size="sm" variant={principal ? 'default' : 'outline'} className={BOTAO_DO_PE} aria-label={nome ? `${rotulo}: ${nome}` : undefined} onClick={aoClicar}>
    {rotulo}
  </Button>
);

export function AVaga({ v, aoConvidar, aoMudar, aoFechar }: { v: VagaNaTela; aoConvidar: () => void; aoMudar: () => void; aoFechar: () => void }) {
  const pronto = quemEstaPronto(v);
  const falta = faltaChamar(v);
  return (
    <Bloco titulo="A vaga aberta">
      <Pares>
        <Par rotulo="A vaga">{nomeDaVaga(v)}</Par>
        <Par rotulo="Quando">{v.quando}</Par>
        <Par rotulo="Aberta">
          <span className="inline-block first-letter:uppercase">{haDias(v.abertaHa)}</span>
        </Par>
        <Par rotulo="Fichas">{v.fichas}</Par>
      </Pares>
      <p className="break-words text-sm">
        <b>{pronto.quantas}</b>
        {pronto.resto} {falta}
      </p>
      <div className="flex flex-wrap gap-2">
        {v.chamar.length > 0 && <Botao rotulo="Convidar para a entrevista" principal aoClicar={aoConvidar} />}
        <Botao rotulo="Mudar os dias e o horário" aoClicar={aoMudar} />
        <Botao rotulo="Fechar a vaga" aoClicar={aoFechar} />
      </div>
    </Bloco>
  );
}

export function OsHorarios({ horarios, aoAbrir, aoTirar }: { horarios: readonly HorarioNaTela[]; aoAbrir: () => void; aoTirar: (h: HorarioNaTela) => void }) {
  const livres = horarios.filter((h) => !h.quem).length;
  return (
    <Bloco titulo="Os horários de entrevista">
      {horarios.length === 0 ? (
        <p className="text-sm">Nenhum horário aberto. É por eles que a pessoa escolhe quando vem.</p>
      ) : (
        <>
          <ul className="divide-y divide-border">
            {horarios.map((h) => (
              <Linha key={h.id} titulo={h.escrito.charAt(0).toUpperCase() + h.escrito.slice(1)}>
                {h.quem ? (
                  <Selo tom="info" quebrar>
                    {h.quem.nome}
                  </Selo>
                ) : (
                  <span className="flex flex-wrap items-center gap-2">
                    <Selo tom="neutro">Livre</Selo>
                    <Botao rotulo="Tirar" nome={h.escrito} aoClicar={() => aoTirar(h)} />
                  </span>
                )}
              </Linha>
            ))}
          </ul>
          <Dica>{quantos(livres, 'livre', 'livres')}. Um horário é de uma pessoa só.</Dica>
        </>
      )}
      <Botao rotulo={horarios.length ? 'Abrir mais horários' : 'Abrir horários'} aoClicar={aoAbrir} />
    </Bloco>
  );
}

export function OndeAVagaEsta({ v, presidente, aoCopiar, aoAvisar }: { v: VagaNaTela; presidente: boolean; aoCopiar: (l: { codigo: Lugar; nome: string }) => void; aoAvisar: () => void }) {
  return (
    <Bloco titulo="Onde a vaga está">
      <ul className="divide-y divide-border">
        <Linha titulo="Página da loja" apoio={fichas(v.pagina.fichas)}>
          {v.pagina.noAr ? <Selo tom="ok">No ar</Selo> : <Selo tom="aviso">Desligada</Selo>}
        </Linha>
        {v.lugares.map((l) => (
          <Linha key={l.codigo} titulo={l.nome} apoio={fichas(l.fichas)}>
            <Botao rotulo="Copiar o texto" nome={l.nome} aoClicar={() => aoCopiar(l)} />
          </Linha>
        ))}
        {v.conversa > 0 && <Linha titulo="Conversa no WhatsApp da loja" apoio={fichas(v.conversa)} />}
        <Linha titulo="Banco de talentos" apoio={v.banco ? `${pessoas(v.banco)} que ${v.banco === 1 ? 'aceitou' : 'aceitaram'} receber` : 'Ninguém para avisar agora'}>
          {!presidente ? <Selo tom="neutro">Só o presidente</Selo> : v.banco > 0 && <Botao rotulo="Avisar" nome="o banco de talentos" aoClicar={aoAvisar} />}
        </Linha>
      </ul>
      <Dica>O texto sai pronto. Quem publica fora do Regem é você.</Dica>
    </Bloco>
  );
}

/** Da página à contratação, nos últimos 30 dias. Soma as lojas: o gerente não recebe os números. */
export function OndeDesistem({ t, aoVer }: { t: TelaDasVagas; aoVer: () => void }) {
  const c = t.caminho;
  if (!c)
    return (
      <Bloco titulo="Onde as pessoas desistem">
        <p className="break-words text-sm">Este quadro soma as lojas. Só o presidente vê.</p>
      </Bloco>
    );
  const primeiro = c.passos[0]?.n ?? 0;
  if (!c.passos.some((p) => p.n))
    return (
      <Bloco titulo="Onde as pessoas desistem">
        <p className="break-words text-sm">Ninguém abriu a Página de vagas nos últimos 30 dias.</p>
      </Bloco>
    );
  return (
    <Bloco titulo="Onde as pessoas desistem">
      <ul className="space-y-2 text-sm" aria-label="Da página à contratação, nos últimos 30 dias">
        {c.passos.map((p) => (
          <li key={p.nome} className="space-y-1">
            <span className="flex flex-wrap justify-between gap-x-3">
              <span className="min-w-0 break-words">{p.nome}</span>
              <b className="font-mono">{p.n}</b>
            </span>
            <span className="block h-2 overflow-hidden rounded bg-secondary" aria-hidden="true">
              <span className="block h-full rounded bg-info" style={{ width: `${larguraDoPasso(p.n, primeiro)}%` }} />
            </span>
          </li>
        ))}
      </ul>
      <Dica>Os últimos 30 dias, nas lojas que você vê.</Dica>
      {c.frase && <p className="break-words text-sm">{c.frase}</p>}
      {c.naConducao > 0 && <Botao rotulo="Ver o que mudou" aoClicar={aoVer} />}
    </Bloco>
  );
}

/** Nenhuma vaga aberta, a função que está na página sem os dias, ou a loja que ainda não tem a página. */
export function OQueFalta({ t, aoAbrir, aoCompletar, aoVerAPagina }: {
  t: TelaDasVagas;
  aoAbrir: () => void;
  aoCompletar: (f: { lojaId: string; funcao: string }) => void;
  aoVerAPagina: () => void;
}) {
  const semPagina = semAPagina(t.lojas);
  return (
    <>
      {t.semHorario.map((s) => (
        <Faixa key={`${s.lojaId}-${s.funcao}`} tom="aviso" titulo={`${s.nome}, ${s.loja}: faltam os dias e o horário`}>
          <span className="block">Esta vaga já está na Página de vagas. Sem os dias e o horário, eu não sei quem pode.</span>
          <Button type="button" size="sm" variant="outline" className={`mt-2 ${BOTAO_DO_PE}`} onClick={() => aoCompletar(s)}>
            Dizer os dias e o horário
          </Button>
        </Faixa>
      ))}
      {semPagina && (
        <Faixa tom="info" titulo={semPagina}>
          <span className="block">É por ela que as fichas chegam.</span>
          <Button type="button" size="sm" variant="outline" className={`mt-2 ${BOTAO_DO_PE}`} onClick={aoVerAPagina}>
            Montar a página
          </Button>
        </Faixa>
      )}
      {!t.vagas.length && !t.semHorario.length && (
        <Faixa tom="info" titulo="Nenhuma vaga aberta">
          <span className="block">Abra a vaga com os dias e o horário, e eu ponho as fichas na ordem.</span>
          <Button type="button" size="sm" className={`mt-2 ${BOTAO_DO_PE}`} onClick={aoAbrir}>
            Abrir uma vaga
          </Button>
        </Faixa>
      )}
    </>
  );
}
