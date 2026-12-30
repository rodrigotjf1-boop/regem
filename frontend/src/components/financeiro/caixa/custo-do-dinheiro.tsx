'use client';

import { useId, useState } from 'react';
import Link from 'next/link';
import { Trash2 } from 'lucide-react';
import { apiCaixa } from '@/lib/api-caixa-90-dias';
import { emMil, type CustoDoDinheiro, type PropostaNaTela } from '@/lib/caixa-90-dias';
import { Button, buttonVariants } from '@/components/ui/button';
import { Filtros, FiltroSelect, ListaDados, NomeComApoio, Selo, texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Falhou, useLeitura } from '../contas/leitura';
import { Faixa, Par, Pares } from '../contas/pecas';
import type { DialogoDoCaixa } from './dialogos';
import { Dica, Linha, Linhas, Quadrinho, Reais } from './pecas';

// QUANTO CUSTA O DINHEIRO (protótipo `mockups/regem-caixa-e-contratos.html`, CX-7 e CX-8): cada crédito em reais, pela taxa que o Banco Central
// publica; as propostas comparadas pelo total pago; o que sai sem ninguém ver; e o nome da empresa no Banco Central. Só compara: quem pede e quem
// contrata é a pessoa, no banco.

type Abrir = (d: DialogoDoCaixa) => void;

export function CustoDoDinheiroNaTela({ vez, abrir }: { vez: number; abrir: Abrir }) {
  const { l, carregar } = useLeitura<CustoDoDinheiro>(apiCaixa.credito, vez, 'Não consegui ler o custo do dinheiro agora. Nada mudou.');
  const id = useId();
  if (l.tipo === 'lendo')
    return (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          Lendo o custo do dinheiro…
        </p>
        <SkeletonList rows={5} />
      </div>
    );
  if (l.tipo === 'erro') return <Falhou msg={l.msg} tentar={carregar} />;
  const v = l.v;
  return (
    <div className="space-y-4">
      {l.velha && <Falhou msg={`${l.velha} O que está abaixo é o que eu já tinha lido.`} tentar={carregar} />}
      <p className={`break-words text-sm ${texto2}`}>Quando mudar uma data não basta. As opções lado a lado, em reais. Quem contrata é você, no banco.</p>
      <QuantoSaiDoBolso b={v.bolso} />
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <Quadrinho id={`${id}-semver`} titulo="O que sai sem ninguém ver">
          {v.semVer.length ? (
            <Linhas>
              {v.semVer.map((x) => (
                <Linha key={`${x.titulo}-${x.texto}`} titulo={x.titulo} texto={x.texto}>
                  <Link href={x.onde.rota} className={buttonVariants({ size: 'sm', variant: 'outline' })}>
                    {x.onde.rotulo}
                  </Link>
                </Linha>
              ))}
            </Linhas>
          ) : (
            <p>No extrato que está no Regem, nada desde o começo do mês passado: nem antecipação automática, nem juro do limite.</p>
          )}
        </Quadrinho>
        <Quadrinho id={`${id}-nome`} titulo="No nome da empresa">
          <Linhas>
            {v.noNome.map((x) => (
              <Linha key={x.qual} titulo={x.titulo} texto={x.texto}>
                {x.onde ? (
                  <Link href={x.onde.rota} aria-label={`${x.onde.rotulo}: ${x.titulo}`} className={buttonVariants({ size: 'sm', variant: x.estaNaHora ? 'default' : 'outline' })}>
                    {x.onde.rotulo}
                  </Link>
                ) : (
                  <Button type="button" size="sm" variant={x.estaNaHora ? 'default' : 'outline'} onClick={() => abrir({ qual: x.qual })}>
                    {x.qual === 'registrato' ? 'Como olhar' : 'Como ligar'}
                  </Button>
                )}
              </Linha>
            ))}
          </Linhas>
        </Quadrinho>
      </div>
      <Propostas v={v.propostas} abrir={abrir} />
      <Quadrinho id={`${id}-pronampe`} titulo="Pronampe, o crédito do governo para empresa pequena">
        {v.pronampe.falta ? (
          <Faixa tom="info">{v.pronampe.falta}</Faixa>
        ) : (
          <Pares>
            {v.pronampe.linhas.map((x) => (
              <Par key={x.titulo} rotulo={x.titulo}>
                <Reais centavos={x.centavos} />
              </Par>
            ))}
          </Pares>
        )}
        <ul className="list-disc space-y-1 pl-5">
          {v.pronampe.dicas.map((d) => (
            <li key={d} className="break-words">
              {d}
            </li>
          ))}
        </ul>
        <Button type="button" size="sm" variant="outline" onClick={() => abrir({ qual: 'papeis', ano: Number(v.hoje.slice(0, 4)) - 1 })}>
          Ver os papéis do pedido
        </Button>
      </Quadrinho>
    </div>
  );
}

const unicos = (L: readonly number[]): number[] => [...new Set(L)];
function QuantoSaiDoBolso({ b }: { b: CustoDoDinheiro['bolso'] }) {
  const id = useId();
  const valores = unicos(b.contas.map((c) => c.valorCentavos));
  const prazos = unicos(b.contas.map((c) => c.dias));
  const [valor, setValor] = useState(valores[1] ?? valores[0]);
  const [dias, setDias] = useState(prazos[1] ?? prazos[0]);
  const custos = b.contas.find((c) => c.valorCentavos === valor && c.dias === dias)?.custos ?? [];
  const linhas = b.tipos.map((t, i) => ({ ...t, custo: custos[i] ?? null }));
  return (
    <Quadrinho id={`${id}-bolso`} titulo="Quanto sai do bolso">
      <p className="break-words">{b.topo}</p>
      <Filtros>
        <FiltroSelect id={`${id}-valor`} rotulo="Preciso de" opcoes={valores.map((v) => ({ v: String(v), rotulo: emMil(v) }))} valor={String(valor)} aoMudar={(v) => setValor(Number(v))} />
        <FiltroSelect id={`${id}-dias`} rotulo="Por" opcoes={prazos.map((d) => ({ v: String(d), rotulo: `${d} dias` }))} valor={String(dias)} aoMudar={(v) => setDias(Number(v))} />
      </Filtros>
      <ListaDados<(typeof linhas)[number]>
        legenda="Quanto custa cada tipo de dinheiro"
        linhas={linhas}
        chave={(x) => x.tipo}
        nome={(x) => x.nome}
        colunas={[
          { titulo: 'De onde vem', classe: 'min-w-44', celula: (x) => <NomeComApoio nome={x.nome} apoio={x.semana} /> },
          { titulo: 'Juro por ano', celula: (x) => <span className="whitespace-nowrap">{x.porAno ?? 'Falta a taxa'}</span> },
          { titulo: 'Sai do bolso', celula: (x) => (x.custo === null ? 'Falta a taxa' : <Reais centavos={x.custo} forte />) },
        ]}
      />
      <Dica>{b.dica}</Dica>
    </Quadrinho>
  );
}

function Propostas({ v, abrir }: { v: CustoDoDinheiro['propostas']; abrir: Abrir }) {
  const id = useId();
  const tem = v.linhas.length > 0;
  return (
    <Quadrinho
      id={`${id}-propostas`}
      titulo="As propostas que você recebeu"
      acao={
        <Button type="button" size="sm" onClick={() => abrir({ qual: 'proposta' })}>
          {tem ? 'Pôr outra proposta' : 'Pôr uma proposta'}
        </Button>
      }
    >
      {v.frase && <p className="break-words">{v.frase}</p>}
      {tem ? (
        <ListaDados<PropostaNaTela>
          legenda="As propostas, da mais barata à mais cara"
          linhas={v.linhas}
          chave={(x) => x.id}
          nome={(x) => x.nome}
          colunas={[
            {
              titulo: 'Proposta', classe: 'min-w-56',
              celula: (x) => (
                <NomeComApoio nome={x.nome} apoio={[x.emprestam, x.falta].filter(Boolean).join('. ')}>
                  {x.etiqueta && (
                    <Selo tom="ok" quebrar>
                      {x.etiqueta}
                    </Selo>
                  )}
                </NomeComApoio>
              ),
            },
            { titulo: 'Juro por mês', classe: 'min-w-28', celula: (x) => <span className="whitespace-nowrap">{x.juroMes}</span> },
            { titulo: 'Parcela', celula: (x) => <Reais centavos={x.parcelaCentavos} /> },
            { titulo: 'Seguro, tarifa e imposto', inteira: true, celula: (x) => (x.alemDoJuroCentavos ? <Reais centavos={x.alemDoJuroCentavos} /> : 'Nada') },
            { titulo: 'Total', celula: (x) => <Reais centavos={x.totalCentavos} forte /> },
            { titulo: 'Por ano, tudo somado', inteira: true, classe: 'min-w-36', celula: (x) => <span className="whitespace-nowrap">{x.porAno ?? 'Não dá para dizer'}</span> },
          ]}
          acoes={(x) => [{ rotulo: 'Tirar', icone: Trash2, tom: 'perigo', aoClicar: () => abrir({ qual: 'tirar', p: x }) }]}
        />
      ) : (
        <p>Nenhuma ainda. Ponha a que o banco mandou, e eu digo quanto ela custa com tudo somado.</p>
      )}
      <Dica>Eu só comparo. Não mando proposta a banco nenhum.</Dica>
    </Quadrinho>
  );
}
