'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Gaveta } from '@/components/ui/sobreposto';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';
import { apiCardapioDePapel } from '@/lib/api-cardapio-papel';
import {
  FOLHAS,
  FRASE_DA_LEI,
  alternarCategoria,
  folhaPronta,
  fraseDaUltima,
  opcoesIniciais,
  pausadosDaFolha,
  resumirNomes,
  type DadosDaGaveta,
  type OpcoesDaFolha,
} from '@/lib/cardapio-de-papel';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';

// O BOTÃO E A GAVETA "CARDÁPIO DE PAPEL" (mig 616; protótipo `mockups/regem-cardapio-de-papel.html`, aba "Na tela"): escolher a
// folha, conferir o que fica de fora e baixar. O servidor monta o arquivo com o preço do balcão (PA-1) e guarda os preços que
// escreveu; o aviso do papel velho é a faixa `papel-com-preco-antigo.tsx`. No servidor da loja a gaveta só aponta a nuvem (PA-10).

const mensagem = (e: unknown) => (e instanceof Error ? e.message : 'Tente de novo em instantes.');

export function CardapioDePapel({ aoBaixar }: { aoBaixar: () => void }) {
  const [aberta, setAberta] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setAberta(true)}
        className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-semibold transition-colors hover:border-primary hover:text-primary"
      >
        <Printer className="h-3.5 w-3.5" aria-hidden="true" />
        Cardápio de papel
      </button>
      {aberta && <GavetaDoPapel aoFechar={() => setAberta(false)} aoBaixar={aoBaixar} />}
    </>
  );
}

function GavetaDoPapel({ aoFechar, aoBaixar }: { aoFechar: () => void; aoBaixar: () => void }) {
  const [dados, setDados] = useState<DadosDaGaveta | null>(null);
  const [opcoes, setOpcoes] = useState<OpcoesDaFolha | null>(null);
  const [falha, setFalha] = useState<string | null>(null);
  const [recusa, setRecusa] = useState<string | null>(null);
  const [baixando, setBaixando] = useState(false);
  const ler = useRef(soAMaisNova()).current;

  const carregar = useCallback(() => {
    setFalha(null);
    void ler(
      () => apiCardapioDePapel.opcoes(),
      (d) => {
        setDados(d);
        // A releitura depois de baixar não mexe no que a pessoa marcou.
        setOpcoes((o) => o ?? opcoesIniciais(d));
      },
      (e) => setFalha(mensagem(e)),
    );
  }, [ler]);
  useEffect(() => {
    if (!NO_SERVIDOR_DA_LOJA) carregar();
  }, [carregar]);

  async function baixar(o: OpcoesDaFolha) {
    setBaixando(true);
    setRecusa(null);
    try {
      await apiCardapioDePapel.baixar(o);
      toast.success(folhaPronta(o.tipo), 6000);
      aoBaixar();
      carregar();
    } catch (e) {
      setRecusa(mensagem(e));
    } finally {
      setBaixando(false);
    }
  }

  const temProduto = !!dados?.categorias.length;
  const semCategoria = opcoes?.categorias?.length === 0;
  return (
    <Gaveta
      titulo="Cardápio de papel"
      aoFechar={aoFechar}
      rodape={
        <>
          {recusa && (
            <p role="alert" className="w-full rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm">
              <b>A folha não saiu.</b> {recusa}
            </p>
          )}
          <Button type="button" variant="outline" onClick={aoFechar}>
            Fechar
          </Button>
          <Button type="button" disabled={!opcoes || !temProduto || semCategoria || baixando} onClick={() => opcoes && void baixar(opcoes)}>
            {baixando ? 'Montando…' : opcoes?.tipo === 'braile' ? 'Baixar o texto' : 'Baixar o PDF'}
          </Button>
        </>
      }
    >
      {NO_SERVIDOR_DA_LOJA ? (
        <Aviso titulo="O cardápio de papel sai pela nuvem.">Abra app.dmsregem.com, em Cadastros › Cardápio, e baixe a folha de lá.</Aviso>
      ) : dados && !temProduto ? (
        <Aviso titulo="Nada para imprimir.">
          Nenhum produto com preço está à venda no balcão. Confira o preço e o &quot;Ativo no balcão (PDV)&quot; de cada produto, em Cadastros › Cardápio.
        </Aviso>
      ) : dados && opcoes ? (
        <Formulario dados={dados} opcoes={opcoes} aoMudar={(mudou) => setOpcoes({ ...opcoes, ...mudou })} />
      ) : falha ? (
        <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-3 text-sm">
          <p>
            <b>Não deu para ler o cardápio agora.</b> {falha}
          </p>
          <Button type="button" size="sm" variant="outline" className="mt-2" onClick={carregar}>
            Tentar de novo
          </Button>
        </div>
      ) : (
        <p role="status" className="text-sm text-secondary-foreground">
          Lendo o cardápio…
        </p>
      )}
    </Gaveta>
  );
}

function Formulario({ dados, opcoes, aoMudar }: { dados: DadosDaGaveta; opcoes: OpcoesDaFolha; aoMudar: (o: Partial<OpcoesDaFolha>) => void }) {
  const todas = dados.categorias.map((c) => c.id);
  const pausados = pausadosDaFolha(dados, opcoes);
  const marcada = (id: string) => !opcoes.categorias || opcoes.categorias.includes(id);
  return (
    <div className="grid gap-5">
      <p className="text-sm text-secondary-foreground">{fraseDaUltima(dados.ultima)}</p>

      <Grupo titulo="O que imprimir">
        {FOLHAS.map((f) => (
          <Escolha key={f.tipo} tipo="radio" titulo={f.nome} dica={f.dica} marcada={opcoes.tipo === f.tipo} aoMudar={() => aoMudar({ tipo: f.tipo })} />
        ))}
      </Grupo>

      {opcoes.tipo !== 'braile' && (
        <Grupo titulo="Tamanho da letra">
          <div className="flex flex-wrap gap-2">
            <Ficha marcada={opcoes.letra === 'normal'} aoClicar={() => aoMudar({ letra: 'normal' })}>
              Normal, duas colunas
            </Ficha>
            <Ficha marcada={opcoes.letra === 'grande'} aoClicar={() => aoMudar({ letra: 'grande' })}>
              Grande, uma coluna
            </Ficha>
          </div>
        </Grupo>
      )}

      {(opcoes.tipo !== 'porta' || pausados.length > 0) && (
        <Grupo titulo="O que vai na folha">
          {opcoes.tipo !== 'porta' && (
            <>
              <Escolha tipo="checkbox" titulo="A descrição" marcada={opcoes.descricao} aoMudar={(v) => aoMudar({ descricao: v })} />
              <Escolha
                tipo="checkbox"
                titulo="Os adicionais pagos"
                dica="Uma linha por categoria quando são os mesmos."
                marcada={opcoes.adicionais}
                aoMudar={(v) => aoMudar({ adicionais: v })}
              />
              {dados.temAlergenos && (
                <Escolha
                  tipo="checkbox"
                  titulo="Os alérgenos e avisos"
                  dica="Onde falta informação, sai &quot;não informado&quot;. O asterisco do prato cru sai sempre."
                  marcada={opcoes.alergenos}
                  aoMudar={(v) => aoMudar({ alergenos: v })}
                />
              )}
              <Escolha tipo="checkbox" titulo="&quot;A taxa de serviço de 10% é opcional&quot;" marcada={opcoes.taxaServico} aoMudar={(v) => aoMudar({ taxaServico: v })} />
            </>
          )}
          {pausados.length > 0 && (
            <Escolha
              tipo="checkbox"
              titulo="Pôr também os pausados"
              dica={`Pausados agora no Regem: ${resumirNomes(pausados)}.`}
              marcada={opcoes.pausados}
              aoMudar={(v) => aoMudar({ pausados: v })}
            />
          )}
        </Grupo>
      )}

      <Grupo titulo="Categorias">
        <div className="flex flex-wrap gap-2">
          {dados.categorias.map((c) => (
            <Ficha key={c.id} marcada={marcada(c.id)} aoClicar={() => aoMudar({ categorias: alternarCategoria(opcoes.categorias, c.id, todas) })}>
              {c.nome}
            </Ficha>
          ))}
        </div>
        {dados.categorias.length > 1 && (
          <button
            type="button"
            className="min-h-10 justify-self-start text-sm font-semibold underline underline-offset-2"
            onClick={() => aoMudar({ categorias: opcoes.categorias ? null : [] })}
          >
            {opcoes.categorias ? 'Marcar todas' : 'Desmarcar todas'}
          </button>
        )}
        {opcoes.categorias?.length === 0 && (
          <p role="alert" className="text-sm font-semibold text-destructive">
            Marque ao menos uma categoria.
          </p>
        )}
      </Grupo>

      {dados.semPreco.length > 0 && (
        <p className="rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-sm">
          <b>Sem preço no balcão, não {dados.semPreco.length === 1 ? 'entra' : 'entram'} na folha:</b> {resumirNomes(dados.semPreco)}.
        </p>
      )}
      <p className="text-sm text-secondary-foreground">{FRASE_DA_LEI}</p>
    </div>
  );
}

function Aviso({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <p className="rounded-lg border border-info/40 bg-info/10 px-3 py-3 text-sm">
      <b>{titulo}</b> {children}
    </p>
  );
}

function Grupo({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-2 font-display text-sm font-bold">{titulo}</legend>
      <div className="grid gap-2">{children}</div>
    </fieldset>
  );
}

function Escolha({ tipo, titulo, dica, marcada, aoMudar }: { tipo: 'radio' | 'checkbox'; titulo: string; dica?: string; marcada: boolean; aoMudar: (v: boolean) => void }) {
  return (
    <label className={cn('flex min-w-0 cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5', marcada ? 'border-primary bg-primary/10' : 'border-input')}>
      <input
        type={tipo}
        name={tipo === 'radio' ? 'folha-do-papel' : undefined}
        checked={marcada}
        onChange={(e) => aoMudar(e.target.checked)}
        className="mt-0.5 h-5 w-5 flex-none accent-primary"
      />
      <span className="min-w-0">
        <span className="block text-sm font-semibold">{titulo}</span>
        {dica && <span className="block break-words text-xs text-secondary-foreground">{dica}</span>}
      </span>
    </label>
  );
}

function Ficha({ marcada, aoClicar, children }: { marcada: boolean; aoClicar: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={marcada}
      onClick={aoClicar}
      className={cn(
        'min-h-10 min-w-0 max-w-full break-words rounded-md border px-3 py-1.5 text-left text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
        marcada ? 'border-foreground bg-foreground text-background' : 'border-input bg-card text-secondary-foreground hover:border-secondary-foreground hover:text-foreground',
      )}
    >
      {children}
    </button>
  );
}
