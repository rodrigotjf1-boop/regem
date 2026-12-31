'use client';

import { useState } from 'react';
import { ApiError, api, handleApiError } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Dialogo, Gaveta } from '@/components/ui/sobreposto';
import type { LinhaDita, PerfilNaTela } from '@/lib/perfil-do-mister';

// MISTER › JEITO E MEMÓRIA › O QUE ELE APRENDEU DE MIM — a gaveta "Dizer uma coisa" e o diálogo "Apagar tudo" (protótipo
// `mockups/regem-mister-para-voce.html`). O que cabe numa linha quem confere é o servidor; a recusa aparece no campo, com o que foi escrito.

/** A recusa que aponta para outro bloco desta mesma página: a hora de ficar quieto e o "pare de me mandar". */
const LEVAM_AO_HORARIO = ['QUIETO', 'PARAR'];
/** A linha mudou por outro caminho (a conversa, outra aba): a tela relê por baixo da gaveta. */
const FICOU_VELHA = ['JA_MUDOU', 'NAO_ACHEI', 'CHEIO', 'REPETIDA'];

export function GavetaDoPerfil({
  perfil,
  linha,
  aoSalvar,
  aoFicarVelha,
  aoIrAoHorario,
  aoFechar,
}: {
  perfil: Pick<PerfilNaTela, 'assuntos' | 'sobres' | 'letras'>;
  /** Nula: uma linha nova. */
  linha: LinhaDita | null;
  aoSalvar: (resposta: unknown) => void;
  aoFicarVelha: () => void;
  aoIrAoHorario: () => void;
  aoFechar: () => void;
}) {
  const [assunto, setAssunto] = useState(linha?.assunto ?? '');
  const [sobre, setSobre] = useState(linha?.sobre ?? '');
  const [ordem, setOrdem] = useState(linha?.ordem ?? '');
  const [erro, setErro] = useState<{ texto: string; campo: 'assunto' | 'ordem'; horario: boolean } | null>(null);
  const [gravando, setGravando] = useState(false);

  const salvar = async () => {
    if (gravando) return;
    if (!assunto) return setErro({ texto: 'Escolha um assunto da lista.', campo: 'assunto', horario: false });
    if (!ordem.trim()) return setErro({ texto: 'Escreva o que você quer.', campo: 'ordem', horario: false });
    setGravando(true);
    setErro(null);
    try {
      const corpo = { assunto, ...(sobre ? { sobre } : {}), ordem };
      aoSalvar(await api.post(linha ? `/mister/perfil/linhas/${linha.id}/mudar` : '/mister/perfil/linhas', corpo));
    } catch (e) {
      const codigo = e instanceof ApiError ? (e.code ?? '') : '';
      setErro({ texto: handleApiError(e, 'Não consegui salvar agora. Tente de novo.'), campo: codigo === 'ASSUNTO' ? 'assunto' : 'ordem', horario: LEVAM_AO_HORARIO.includes(codigo) });
      if (FICOU_VELHA.includes(codigo)) aoFicarVelha();
      setGravando(false);
    }
  };

  const recusa = erro && (
    <div id="perfil-erro" role="alert" className="space-y-2 rounded-md border-l-4 border-destructive bg-destructive/10 px-3 py-2 text-sm">
      <p className="break-words font-medium">{erro.texto}</p>
      {erro.horario && (
        <Button type="button" variant="outline" className="h-auto min-h-11 whitespace-normal py-2 text-left" onClick={aoIrAoHorario}>
          Ir para &quot;Quando ele pode falar&quot;
        </Button>
      )}
    </div>
  );

  return (
    <Gaveta
      titulo={linha ? 'Mudar' : 'Dizer uma coisa'}
      aoFechar={aoFechar}
      voltarPara="t-disse"
      rodape={
        <>
          <Button type="button" variant="outline" disabled={gravando} onClick={aoFechar}>
            Cancelar
          </Button>
          <Button type="button" disabled={gravando} onClick={() => void salvar()}>
            {gravando ? 'Salvando…' : 'Salvar'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className={`text-sm ${texto2}`}>Uma frase sobre como você quer que o Mister fale com você. Não vale para as outras pessoas.</p>
        <div className="space-y-1">
          <Label htmlFor="perfil-assunto">Assunto</Label>
          <Select
            id="perfil-assunto"
            value={assunto}
            aria-invalid={erro?.campo === 'assunto' || undefined}
            aria-describedby={erro?.campo === 'assunto' ? 'perfil-erro' : undefined}
            onChange={(e) => {
              setAssunto(e.target.value);
              setErro(null);
            }}
          >
            <option value="" disabled>
              Escolha
            </option>
            {perfil.assuntos.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </Select>
          {erro?.campo === 'assunto' && recusa}
        </div>
        <div className="space-y-1">
          <Label htmlFor="perfil-sobre">Sobre o quê</Label>
          <Select
            id="perfil-sobre"
            value={sobre}
            onChange={(e) => {
              setSobre(e.target.value);
              setErro(null);
            }}
          >
            <option value="">O Regem vê pela frase</option>
            {perfil.sobres.map((s) => (
              <option key={s.valor} value={s.valor}>
                {s.nome}
              </option>
            ))}
          </Select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="perfil-ordem">O que você quer</Label>
          <textarea
            id="perfil-ordem"
            rows={4}
            maxLength={perfil.letras}
            value={ordem}
            placeholder="Ex.: Chamar na hora só quando passar de R$ 1.000,00."
            aria-invalid={erro?.campo === 'ordem' || undefined}
            aria-describedby={erro?.campo === 'ordem' ? 'perfil-conta perfil-erro' : 'perfil-conta'}
            className="w-full rounded-md border border-input bg-card px-3 py-2 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onChange={(e) => {
              setOrdem(e.target.value);
              setErro(null);
            }}
          />
          <p id="perfil-conta" className={`text-sm ${texto2}`}>
            <span className="font-mono">{ordem.length}</span> de <span className="font-mono">{perfil.letras}</span> letras
          </p>
          {erro?.campo === 'ordem' && recusa}
        </div>
      </div>
    </Gaveta>
  );
}

export function DialogoApagarTudo({ ocupado, aoApagar, aoFechar }: { ocupado: boolean; aoApagar: () => void; aoFechar: () => void }) {
  return (
    <Dialogo
      alerta
      titulo="Apagar tudo o que ele aprendeu?"
      aoFechar={aoFechar}
      voltarPara="t-perfil"
      rodape={
        <>
          <Button type="button" variant="outline" data-foco-inicial disabled={ocupado} onClick={aoFechar}>
            Voltar
          </Button>
          <Button type="button" variant="destructive" disabled={ocupado} onClick={aoApagar}>
            {ocupado ? 'Apagando…' : 'Apagar tudo'}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <p>O Mister volta ao começo com você. Sai o que você disse, o que ele percebeu, o resumo e a lista do que mudou, e a conta das suas respostas recomeça.</p>
        <p>
          Não mudam o horário de ficar quieto, o que você pediu para ele não mandar, os avisos obrigatórios e o que ele anotou na conversa quando você pediu
          &quot;lembra que…&quot;.
        </p>
        <p className="font-semibold">Não dá para desfazer.</p>
      </div>
    </Dialogo>
  );
}
