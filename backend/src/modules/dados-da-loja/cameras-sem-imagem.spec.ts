import 'reflect-metadata';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { RequestMethod } from '@nestjs/common';
import { getMetadataStorage } from 'class-validator';
import { colunasDasMigrations } from './colunas-das-migrations.teste-spec';
import * as portas from './dto/cameras.dto';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O REGEM NÃO VÊ, NÃO RECEBE E NÃO GUARDA IMAGEM DE CÂMERA (CD-9). Aqui cada porta das câmeras, cada campo que ela lê e cada coluna que guarda está
// escrito numa lista fechada: um campo novo (um vídeo, o endereço de uma câmera, a senha de um gravador) reprova até alguém ler esta linha.
//
// A única imagem que entra é uma foto que a loja tira: a da câmera no teto ou a da placa na parede. Os bytes são conferidos em `cameras-pg.teste-spec.ts`.

/** O que nenhum caminho, campo ou coluna das câmeras pode ter no nome. */
const DE_IMAGEM = /v[ií]deo|stream|rtsp|rtmp|onvif|snapshot|frame|ao.?vivo|playback|\bdvr\b|\bnvr\b|imagem|endereco|\burl\b|\bhost\b|\bip\b|porta_de_rede|\blogin\b|usuario|senha|password|token|chave/i;

type Classe = new (...a: any[]) => unknown;
const AQUI = readdirSync(__dirname).filter((f) => f.endsWith('.controller.ts'));
const controladores = AQUI.flatMap((f) => Object.values(require(join(__dirname, f)) as Record<string, unknown>)).filter((c): c is Classe => typeof c === 'function' && Reflect.hasMetadata('path', c));
/** "PUT cameras", de cada função de um controlador. */
const rotasDe = (C: Classe): string[] =>
  Object.getOwnPropertyNames(C.prototype)
    .filter((n) => n !== 'constructor')
    .map((n) => C.prototype[n])
    .filter((fn) => typeof fn === 'function' && Reflect.hasMetadata('path', fn))
    .map((fn) => `${RequestMethod[Reflect.getMetadata('method', fn)]} ${Reflect.getMetadata('path', fn)}`)
    .sort();

it('as portas das câmeras são estas seis, e nenhuma desta área fala de vídeo, endereço ou senha', () => {
  expect(rotasDe(controladores.find((c) => c.name === 'CamerasController') as Classe)).toEqual([
    'GET cameras', 'GET cameras/fotos/:id', 'GET placa', 'POST cameras/acerto', 'POST cameras/conferi', 'PUT cameras',
  ]);
  expect(controladores.length).toBeGreaterThanOrEqual(3);
  // O ":endereco" da página pública é o do link da cópia dos dados.
  expect(controladores.flatMap(rotasDe).filter((r) => DE_IMAGEM.test(r.replace(':endereco', '')))).toEqual([]);
});

it('os campos que as portas das câmeras leem são estes, e nada mais', () => {
  const daClasse = (C: Classe) => [...new Set(getMetadataStorage().getTargetValidationMetadatas(C, '', false, false).map((m) => m.propertyName))].sort();
  const campos = Object.fromEntries(Object.entries(portas).filter(([, C]) => typeof C === 'function').map(([nome, C]) => [nome, daClasse(C as Classe)]));
  expect(campos).toEqual({
    VerCamerasDto: ['lojaId'],
    ConferiCamerasDto: ['lojaId', 'versao'],
    CameraDto: ['id', 'lugar', 'mostra', 'nome', 'pegaPorta'],
    QuemVeDto: ['colaboradorId', 'id', 'nome', 'papel'],
    PlacaDto: ['lugar', 'postaEm'],
    MudarCamerasDto: ['avisoDocumentoId', 'cameras', 'guardaDias', 'lojaId', 'placas', 'quem', 'som', 'tem', 'versao'],
    AcertarCameraDto: ['alvo', 'dias', 'feitoEm', 'lojaId', 'tipo'],
  });
  expect(Object.values(campos).flat().filter((c) => DE_IMAGEM.test(c))).toEqual([]);
});

it('as colunas que guardam as câmeras são estas, e nada mais', () => {
  const todas = colunasDasMigrations();
  const de = (t: string) => [...(todas.get(t)?.keys() ?? [])].filter((c) => c !== 'tenant_id').sort();
  const colunas = Object.fromEntries([...todas.keys()].filter((t) => /camera/.test(t)).sort().map((t) => [t, de(t)]));
  expect(colunas).toEqual({
    // Os ajustes de "Conferir pela câmera e pela foto" (mig 654): liga e desliga, a ciência da equipe e a referência do relatório de impacto. Nenhuma imagem.
    camera_foto_ajuste: [
      'a_partir_de', 'caixa_ligado', 'caixa_ligado_em', 'ciencia_documento_id', 'comparar_foto', 'criado_em', 'impacto_em', 'impacto_nome', 'impacto_ref', 'leitura', 'leitura_em',
      'pedir_outra', 'quando_acabando', 'updated_at', 'versao',
    ],
    dados_camera: ['criado_em', 'id', 'lugar', 'mostra', 'nome', 'pega_porta', 'saiu_em', 'unidade_id', 'virada_em'],
    dados_camera_loja: [
      'atualizado_em', 'aviso_documento_id', 'conferida_em', 'conferida_por', 'conferida_por_nome', 'criado_em', 'guarda_dias', 'som', 'tem_camera', 'unidade_id', 'versao',
    ],
    dados_camera_placa: ['criado_em', 'id', 'lugar', 'posta_em', 'saiu_em', 'unidade_id'],
    dados_camera_quem: ['colaborador_id', 'criado_em', 'id', 'nome', 'papel', 'saiu_em', 'unidade_id'],
  });
  expect(Object.values(colunas).flat().filter((c) => DE_IMAGEM.test(c))).toEqual([]);
  // O único arquivo é o anexo, e o banco só aceita dele foto (e o PDF do boletim, no caso de vazamento).
  expect(de('dados_anexo')).toEqual(['bytes', 'camera_id', 'caso_id', 'conteudo', 'criado_em', 'criado_por', 'criado_por_nome', 'id', 'mime', 'placa_id', 'sha256', 'tipo']);
});

it('o servidor das câmeras não abre conexão com nada: ele não tem como chegar numa câmera', () => {
  const daqui = [...readdirSync(__dirname).filter((f) => /^(cameras|placa-pdf)/.test(f) && !/spec/.test(f)), 'dto/cameras.dto.ts'];
  expect(daqui).toEqual(expect.arrayContaining(['cameras-lidas.ts', 'cameras.controller.ts', 'cameras.service.ts', 'placa-pdf.ts']));
  for (const f of daqui) {
    const codigo = readFileSync(join(__dirname, f), 'utf8');
    expect([f, /\bfetch\(|from '(node:)?(https?|net|tls|dgram|undici)'|axios|WebSocket|buscarUrlPublica|child_process/.test(codigo)]).toEqual([f, false]);
  }
});
