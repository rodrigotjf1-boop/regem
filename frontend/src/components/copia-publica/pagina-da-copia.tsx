'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { baixarAnexo } from '@/lib/anexo-do-servidor';
import { abrirCopia, linkFechou, verCopia, type PaginaDaCopia as Pagina } from '@/lib/api-copia-publica';
import { codigoDaCopia } from '@/lib/dados-da-loja';
import { RegemMark } from '@/components/brand/regem-mark';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

// A PÁGINA DA CÓPIA (`/d/<endereço>`; CD-7 do protótipo `mockups/regem-dados-da-loja.html`): sem login e sem o menu do Regem. Antes do código, ela diz só
// de qual loja é e até quando vale. O link vencido, o fechado e o torto recebem a mesma frase do servidor.

type Estado = { tipo: 'carregando' } | { tipo: 'erro'; texto: string } | { tipo: 'fechado'; texto: string } | { tipo: 'aberto'; p: Pagina };
const frase = (e: unknown) => (e instanceof Error && e.message ? e.message : 'Não consegui abrir agora. Tente de novo.');
const ARQUIVO = 'meus-dados.pdf';

export function PaginaDaCopia({ endereco }: { endereco: string }) {
  const [estado, setEstado] = useState<Estado>({ tipo: 'carregando' });
  const vez = useRef(0);
  const ler = useCallback(async () => {
    const n = ++vez.current;
    setEstado({ tipo: 'carregando' });
    try {
      const p = await verCopia(endereco);
      if (n === vez.current) setEstado({ tipo: 'aberto', p });
    } catch (e) {
      if (n === vez.current) setEstado({ tipo: linkFechou(e) ? 'fechado' : 'erro', texto: frase(e) });
    }
  }, [endereco]);
  useEffect(() => {
    void ler();
  }, [ler]);

  const loja = estado.tipo === 'aberto' ? estado.p.loja : 'Regem';
  return (
    <div className="app-light min-h-screen bg-background font-sans text-foreground">
      <header className="bg-foreground text-card">
        <div className="mx-auto flex max-w-xl items-center gap-3 px-4 py-3">
          <RegemMark className="h-8 w-8 flex-none" />
          <div className="min-w-0">
            <p className="break-words font-display text-base font-bold">{loja}</p>
            <p className="text-xs text-card/80">Seus dados · link com código</p>
          </div>
        </div>
      </header>

      <main className="mx-auto grid max-w-xl gap-3 px-4 py-4" data-link-da-copia data-estado={estado.tipo}>
        {estado.tipo === 'carregando' && (
          <p className="rounded-xl border border-border bg-card p-4 text-sm" role="status">
            Abrindo o link…
          </p>
        )}
        {estado.tipo === 'erro' && (
          <Quadro titulo="Não consegui abrir o link" critico>
            <p className="break-words">{estado.texto}</p>
            <div>
              <Button type="button" variant="outline" onClick={() => void ler()}>
                Tentar de novo
              </Button>
            </div>
          </Quadro>
        )}
        {estado.tipo === 'fechado' && (
          <Quadro titulo="Este link não abre mais">
            <p className="break-words">{estado.texto}</p>
          </Quadro>
        )}
        {estado.tipo === 'aberto' && <PedeOCodigo endereco={endereco} p={estado.p} aoFechar={(texto) => setEstado({ tipo: 'fechado', texto })} />}
        <p className="px-1 text-center text-xs text-foreground/75">Este link é só seu: quem tem o link e o código abre os seus dados. Não mande a ninguém.</p>
      </main>
    </div>
  );
}

function PedeOCodigo({ endereco, p, aoFechar }: { endereco: string; p: Pagina; aoFechar: (texto: string) => void }) {
  const [codigo, setCodigo] = useState('');
  const [abrindo, setAbrindo] = useState(false);
  const [erro, setErro] = useState('');
  const [baixou, setBaixou] = useState(false);
  const campo = useRef<HTMLInputElement>(null);

  const abrir = async (e: React.FormEvent) => {
    e.preventDefault();
    if (abrindo) return;
    setErro('');
    if (codigo.length !== 9) {
      setErro('O código tem 8 letras e números.');
      campo.current?.focus();
      return;
    }
    setAbrindo(true);
    try {
      baixarAnexo(await abrirCopia(endereco, codigo), ARQUIVO);
      setBaixou(true);
    } catch (x) {
      if (linkFechou(x)) return aoFechar(frase(x));
      setErro(frase(x));
      campo.current?.focus();
    } finally {
      setAbrindo(false);
    }
  };

  return (
    <form className="grid gap-3 rounded-xl border border-border bg-card p-4 text-sm" noValidate onSubmit={(e) => void abrir(e)} aria-labelledby="copia-titulo">
      <h1 id="copia-titulo" className="break-words font-display text-lg font-bold">
        A cópia dos seus dados
      </h1>
      <p className="break-words">
        Digite o código que a loja passou a você. O arquivo abre com ele, até <b>{p.ate}</b>.
      </p>
      <div className="grid gap-1.5">
        <Label htmlFor="copia-codigo">Código</Label>
        <Input
          ref={campo}
          id="copia-codigo"
          className="h-12 max-w-56 font-mono text-lg tracking-wider"
          value={codigo}
          onChange={(e) => {
            setCodigo(codigoDaCopia(e.target.value));
            setErro('');
          }}
          placeholder="ABCD-2345"
          autoComplete="off"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          maxLength={9}
          aria-invalid={erro ? true : undefined}
          aria-describedby={erro ? 'copia-erro' : undefined}
        />
        {erro && (
          <p id="copia-erro" className="break-words font-semibold text-destructive" role="alert">
            {erro}
          </p>
        )}
      </div>
      <div>
        <Button type="submit" disabled={abrindo}>
          {abrindo ? 'Abrindo…' : baixou ? 'Baixar de novo' : 'Abrir e baixar'}
        </Button>
      </div>
      {baixou && (
        <p className="break-words font-semibold" role="status">
          Pronto. O arquivo {ARQUIVO} está nos downloads do seu aparelho.
        </p>
      )}
    </form>
  );
}

function Quadro({ titulo, critico = false, children }: { titulo: string; critico?: boolean; children: React.ReactNode }) {
  return (
    <section className={`grid gap-1.5 rounded-xl border p-4 text-sm ${critico ? 'border-destructive/50 bg-destructive/10' : 'border-border bg-card'}`} role="status" aria-labelledby="copia-estado">
      <h1 id="copia-estado" className="break-words font-display text-lg font-bold">
        {titulo}
      </h1>
      {children}
    </section>
  );
}
