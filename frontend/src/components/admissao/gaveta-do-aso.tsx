'use client';

import { useEffect, useRef, useState } from 'react';
import { apiAdmissao, LIMITE_DO_ARQUIVO } from '@/lib/api-admissao';
import { hojeNaLoja } from '@/lib/hoje-na-loja';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Selo, texto2 } from '@/components/ui/lista';
import { Gaveta } from '@/components/ui/sobreposto';
import { dataLonga, primeiroNome } from './textos';

// O EXAME ADMISSIONAL (ASO) — gaveta aberta da gaveta da admissão (protótipo `mockups/regem-contratacao-intermitente.html`,
// aba "Admissão", linhas 2779–2820). Só o resultado (apto ou inapto), a data e a cópia do ASO; nunca diagnóstico. A cópia é
// obrigatória (JPG, PNG, WebP ou PDF até 5 MB — conferido aqui antes de mandar; o servidor confere de novo, pelos bytes).

const TIPOS_ACEITOS = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
const tamanho = (bytes: number) =>
  bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

export function GavetaDoAso({ admissaoId, nome, aoFechar, aoRegistrado }: { admissaoId: string; nome: string; aoFechar: () => void; aoRegistrado: () => void }) {
  const [hoje, setHoje] = useState('');
  const [data, setData] = useState('');
  const [resultado, setResultado] = useState<'apto' | 'inapto' | ''>('');
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [erroArquivo, setErroArquivo] = useState('');
  const [gravando, setGravando] = useState(false);
  const [feito, setFeito] = useState<{ resultado: 'apto' | 'inapto'; data: string } | null>(null);
  const foto = useRef<HTMLInputElement>(null);
  const pdf = useRef<HTMLInputElement>(null);
  const quem = primeiroNome(nome);

  // O "hoje" da loja fora do primeiro desenho (V35): é o teto da data do exame.
  useEffect(() => setHoje(hojeNaLoja()), []);

  function escolher(f: File | undefined) {
    setErroArquivo('');
    if (!f) return;
    if (!TIPOS_ACEITOS.includes(f.type)) {
      setArquivo(null);
      setErroArquivo('Mande uma foto (JPG, PNG ou WebP) ou um PDF.');
      return;
    }
    if (f.size > LIMITE_DO_ARQUIVO) {
      setArquivo(null);
      setErroArquivo('O arquivo passa de 5 MB. Mande a foto ou o PDF com até 5 MB.');
      return;
    }
    setArquivo(f);
  }

  async function registrar() {
    if (!resultado || !data || !arquivo) return;
    setGravando(true);
    try {
      await apiAdmissao.aso(admissaoId, resultado, data, arquivo);
      setFeito({ resultado, data });
      toast.success(`ASO "${resultado}" registrado.`);
      aoRegistrado();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não deu para registrar o exame. Tente de novo.');
    } finally {
      setGravando(false);
    }
  }

  const titulo = `Exame admissional · ${nome}`;
  const dataValida = !!data && (!hoje || data <= hoje);

  if (feito) {
    return (
      <Gaveta
        titulo={titulo}
        aoFechar={aoFechar}
        rodape={
          <Button type="button" onClick={aoFechar} data-foco-inicial>
            Voltar às admissões
          </Button>
        }
      >
        <div className="space-y-3 text-sm" role="status">
          <Selo tom={feito.resultado === 'apto' ? 'ok' : 'critico'}>{feito.resultado === 'apto' ? 'Apto' : 'Inapto'}</Selo>
          {feito.resultado === 'apto' ? (
            <div className="rounded-md border-l-4 border-ok bg-ok/10 px-3 py-2">
              <b className="block">ASO &quot;apto&quot; registrado</b>
              Exame em {dataLonga(feito.data)}. Na lista do que falta, o exame ficou feito.
            </div>
          ) : (
            <>
              <div className="rounded-md border-l-4 border-destructive bg-destructive/10 px-3 py-2">
                <b className="block">ASO &quot;inapto&quot; registrado</b>
                {quem} não pode começar nesta função, e o Regem trava as convocações. Converse com {quem} e com a contabilidade antes de encerrar a admissão.
              </div>
              <p className="m-0">Ninguém vê o motivo médico: o Regem guarda só &quot;inapto&quot;, a data e a cópia do ASO.</p>
              <p className="m-0">Para encerrar, use &quot;Encerrar a admissão&quot; na gaveta da pessoa, em Admissões: ele pede confirmação e o motivo.</p>
            </>
          )}
        </div>
      </Gaveta>
    );
  }

  return (
    <Gaveta
      titulo={titulo}
      aoFechar={aoFechar}
      rodape={
        <>
          <p className={`m-0 mr-auto self-center text-xs ${texto2}`}>Só o presidente e o gerente veem o exame.</p>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Cancelar
          </Button>
          <Button type="button" disabled={gravando || !resultado || !dataValida || !arquivo} onClick={() => void registrar()}>
            {gravando ? 'Registrando…' : 'Registrar o resultado'}
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <Selo tom="neutro">Sem resultado</Selo>
        <p className="m-0">O ASO diz só se a pessoa está apta ou inapta para a função. O Regem guarda o resultado, a data e a cópia do ASO; nunca diagnóstico.</p>

        <div className="space-y-1">
          <Label htmlFor="aso-data">Data do exame</Label>
          <Input id="aso-data" type="date" value={data} max={hoje || undefined} onChange={(e) => setData(e.target.value)} data-foco-inicial />
          {data && hoje && data > hoje && <p className="m-0 text-xs text-destructive">A data do exame não pode ser depois de hoje.</p>}
        </div>

        <fieldset className="space-y-2">
          <legend className="mb-1 text-sm font-bold">Resultado</legend>
          <div className="flex flex-wrap gap-2">
            {(['apto', 'inapto'] as const).map((r) => (
              <label
                key={r}
                htmlFor={`aso-resultado-${r}`}
                className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 ${resultado === r ? 'border-primary bg-primary/10' : 'border-border'}`}
              >
                <input id={`aso-resultado-${r}`} type="radio" name="aso-resultado" className="h-4 w-4" checked={resultado === r} onChange={() => setResultado(r)} />
                {r === 'apto' ? 'Apto' : 'Inapto'}
              </label>
            ))}
          </div>
        </fieldset>

        <div className="space-y-2" role="group" aria-labelledby="aso-copia-rotulo">
          <p id="aso-copia-rotulo" className="m-0 text-sm font-bold">
            A cópia do ASO
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => foto.current?.click()}>
              Tirar foto
            </Button>
            <Button type="button" variant="outline" onClick={() => pdf.current?.click()}>
              Escolher o PDF
            </Button>
          </div>
          <input
            ref={foto}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            capture="environment"
            className="hidden"
            aria-label="Tirar foto do ASO"
            tabIndex={-1}
            onChange={(e) => {
              escolher(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          <input
            ref={pdf}
            type="file"
            accept="application/pdf"
            className="hidden"
            aria-label="Escolher o PDF do ASO"
            tabIndex={-1}
            onChange={(e) => {
              escolher(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          {arquivo && (
            <p className="m-0 break-words" role="status">
              ✓ {arquivo.name} · {tamanho(arquivo.size)}
            </p>
          )}
          {erroArquivo && (
            <p className="m-0 text-destructive" role="alert">
              {erroArquivo}
            </p>
          )}
        </div>

        <div className="rounded-md border-l-4 border-warn bg-warn/10 px-3 py-2">
          <b className="block">Só o ASO</b>
          Nunca anexe exames, laudos nem receitas. O ASO tem só o resultado; o motivo médico fica com a clínica.
        </div>
      </div>
    </Gaveta>
  );
}
