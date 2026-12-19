'use client';

import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Gaveta } from '@/components/ui/sobreposto';
import { texto2 } from '@/components/ui/lista';
import { diaCurto, diaEHora, type PessoaNoRegem, type PessoaSoNaSecullum } from '@/lib/ponto-oficial';
import { apiPontoOficial } from '@/lib/api-ponto-oficial';
import { useState } from 'react';
import { Sigla } from './sigla';

/** "Conferir de novo": a lista de pessoas da Secullum relida na próxima leitura (até 1 minuto); no máximo uma por minuto. */
function ConferirDeNovo() {
  const [estado, setEstado] = useState<'parado' | 'indo' | 'pedido' | 'erro'>('parado');
  const [msg, setMsg] = useState('');
  async function conferir() {
    setEstado('indo');
    try {
      await apiPontoOficial.conferirPessoas();
      setEstado('pedido');
      setMsg('Pedido. A lista de pessoas da Secullum é relida em até 1 minuto.');
    } catch (e) {
      setEstado('erro');
      setMsg(e instanceof Error ? e.message : 'Não deu para pedir agora.');
    }
  }
  return (
    <div className="space-y-1">
      <Button type="button" variant="outline" disabled={estado === 'indo' || estado === 'pedido'} onClick={() => void conferir()}>
        {estado === 'indo' ? 'Pedindo…' : 'Conferir de novo'}
      </Button>
      {msg && (
        <p role="status" className={`text-xs ${estado === 'erro' ? 'text-destructive' : texto2}`}>
          {msg}
        </p>
      )}
    </div>
  );
}

// A GAVETA DE UMA PESSOA EM "PESSOAS NA SECULLUM" (protótipo `mockups/regem-ponto-secullum.html`, aba "Pessoas", "Ver"): quem
// casou pelo CPF (os dois cadastros lado a lado — o nome pode ser diferente, o que casa é o CPF), e o porquê de quem não casou,
// com o que fazer. O CPF sempre mascarado (PS-9); inteiro, só em Cadastros › Colaboradores › Dados pessoais.

/** `i` = a posição na lista do servidor (a chave única de quem só está na Secullum: o CPF vem mascarado e o nome pode repetir). */
export type PessoaDaLista = { tipo: 'regem'; p: PessoaNoRegem; loja: string | null } | { tipo: 'secullum'; p: PessoaSoNaSecullum; i: number };

function Bloco({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2 border-b border-border pb-4 last:border-b-0">
      <h3 className="font-display text-base font-bold">{titulo}</h3>
      {children}
    </section>
  );
}
function Pares({ pares }: { pares: [string, React.ReactNode][] }) {
  return (
    <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[minmax(0,9rem)_minmax(0,1fr)]">
      {pares.map(([r, v]) => (
        <div key={r} className="contents">
          <dt className={`font-bold ${texto2}`}>{r}</dt>
          <dd className="min-w-0 break-words">{v}</dd>
        </div>
      ))}
    </dl>
  );
}
function Faixa({ tom, titulo, children }: { tom: 'aviso' | 'info'; titulo: string; children: React.ReactNode }) {
  return (
    <div role="note" className={`space-y-1 rounded-md border px-3 py-2.5 text-sm ${tom === 'aviso' ? 'border-warn/40 bg-warn/10' : 'border-info/40 bg-info/10'}`}>
      <b className="block">{titulo}</b>
      <span>{children}</span>
    </div>
  );
}
const AbrirCadastros = ({ rotulo }: { rotulo: string }) => (
  <Link
    href="/cadastros"
    className="inline-flex min-h-11 items-center rounded-md border border-input bg-card px-4 text-sm font-medium hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
  >
    {rotulo}
  </Link>
);

export function GavetaDaPessoa({ item, aoFechar }: { item: PessoaDaLista; aoFechar: () => void }) {
  const titulo = item.p.nome;
  const primeiro = item.p.nome.split(' ')[0];
  return (
    <Gaveta titulo={titulo} aoFechar={aoFechar} rodape={<Button type="button" variant="outline" onClick={aoFechar}>Fechar</Button>} fecharNoFundo>
      <div className="space-y-4">
        <p className={`text-sm ${texto2}`}>
          {item.tipo === 'secullum' ? `Só na Secullum${item.p.empresaNome ? ` · ${item.p.empresaNome}` : ''}` : item.loja ? `loja ${item.loja}` : 'Colaborador do Regem'}
        </p>

        {item.tipo === 'regem' && item.p.situacao === 'casado' && (
          <>
            <Bloco titulo="No Regem">
              <Pares pares={[['Nome', item.p.nome], ...(item.loja ? ([['Loja', item.loja]] as [string, string][]) : []), ['CPF', item.p.cpf ?? '—']]} />
            </Bloco>
            <Bloco titulo="Na Secullum">
              <Pares
                pares={[
                  ['Nome', item.p.naSecullum?.nome ?? '—'],
                  ...(item.p.naSecullum?.admissao ? ([['Admissão', diaCurto(item.p.naSecullum.admissao)]] as [string, string][]) : []),
                  ...(item.p.naSecullum?.demissao ? ([['Demissão', diaCurto(item.p.naSecullum.demissao)]] as [string, string][]) : []),
                  ['Casou', item.p.casadoEm ? `Pelo CPF, em ${diaCurto(item.p.casadoEm)} às ${diaEHora(item.p.casadoEm)?.hora ?? '—'}` : 'Pelo CPF'],
                ]}
              />
              <p className={`text-sm ${texto2}`}>O nome pode ser diferente nos dois; o que casa é o CPF.</p>
            </Bloco>
            {item.p.semPis && (
              <Faixa tom="aviso" titulo="A Secullum não tem o PIS desta pessoa">
                Com o relógio <Sigla>REP-C</Sigla> da Portaria 1510, o arquivo do relógio grava o PIS em cada batida. Peça a quem cuida da Secullum para
                conferir o cadastro de {primeiro} lá.
              </Faixa>
            )}
          </>
        )}

        {item.tipo === 'regem' && item.p.situacao === 'sem_cpf' && (
          <>
            <Faixa tom="aviso" titulo="Falta o CPF no cadastro do Regem">
              Sem o CPF, o Regem não acha {primeiro} na Secullum e o ponto não aparece aqui. A pessoa continua batendo normalmente no
              relógio ou no tablet ligado à Secullum.
            </Faixa>
            <Bloco titulo="Como resolver">
              <p className="text-sm">
                Ponha o CPF em Cadastros › Colaboradores › Dados pessoais. Quem pode: o presidente e o gerente. Na próxima leitura, o
                Regem casa sozinho.
              </p>
              <AbrirCadastros rotulo="Abrir Cadastros" />
            </Bloco>
          </>
        )}

        {item.tipo === 'regem' && item.p.situacao === 'nao_esta_na_secullum' && (
          <>
            <Faixa tom="aviso" titulo="O CPF do Regem não está na Secullum">
              O CPF do cadastro{item.p.cpf ? ` (${item.p.cpf})` : ''} não está em nenhuma empresa ligada da Secullum. Pode ser que {primeiro} ainda
              não foi cadastrado na Secullum, ou que o CPF esteja diferente nos dois.
            </Faixa>
            <Bloco titulo="Como resolver">
              <ol className="list-decimal space-y-1 pl-5 text-sm">
                <li>Confira o CPF em Cadastros › Colaboradores › Dados pessoais.</li>
                <li>Peça a quem cuida da Secullum para conferir o cadastro lá.</li>
                <li>O Regem confere de novo a cada leitura; se quiser agora, use &quot;Conferir de novo&quot;.</li>
              </ol>
              <div className="flex flex-wrap gap-2">
                <AbrirCadastros rotulo="Abrir Cadastros" />
                <ConferirDeNovo />
              </div>
            </Bloco>
          </>
        )}

        {item.tipo === 'secullum' && (
          <>
            <Faixa tom="info" titulo="Está na Secullum e não no Regem">
              {item.p.nome} está{item.p.empresaNome ? ` na empresa ${item.p.empresaNome}` : ''} da Secullum, e nenhum colaborador do Regem tem
              este CPF{item.p.cpf ? ` (${item.p.cpf})` : ''}. Pode ser alguém desligado no Regem ou que falta cadastrar.
            </Faixa>
            <Bloco titulo="Como resolver">
              <p className="text-sm">
                Se a pessoa trabalha na loja, cadastre em Cadastros › Colaboradores, com o CPF em Dados pessoais. Se ela saiu, o
                desligamento também é feito na Secullum.
              </p>
              <AbrirCadastros rotulo="Abrir Cadastros" />
            </Bloco>
          </>
        )}
      </div>
    </Gaveta>
  );
}
