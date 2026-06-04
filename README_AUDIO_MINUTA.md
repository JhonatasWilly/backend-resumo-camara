# Funcionalidade: gerar minuta legislativa por áudio

## Rotas adicionadas

### POST /api/transcrever-audio
Também disponível em `/transcrever-audio`.

Recebe um arquivo no campo `audio` via `multipart/form-data` e retorna:

```json
{
  "transcricao": "texto transcrito do áudio"
}
```

### POST /api/gerar-projeto-por-audio
Também disponível em `/gerar-projeto-por-audio`.

Recebe um arquivo no campo `audio` via `multipart/form-data` e gera uma minuta legislativa completa.
Também aceita o campo `transcricao`, caso você queira testar sem enviar áudio.

Campos opcionais:

- `tipoDocumento`
- `autor`
- `municipio`
- `camara`

Retorno esperado:

```json
{
  "transcricao": "texto transcrito",
  "tipoDocumento": "Projeto de Lei",
  "titulo": "...",
  "ementa": "...",
  "introducao": "...",
  "corpo": "...",
  "justificativa": "...",
  "alertas": ["..."],
  "camposPendentes": ["..."],
  "minuta": {
    "tipoDocumento": "Projeto de Lei",
    "titulo": "...",
    "ementa": "...",
    "introducao": "...",
    "corpo": "...",
    "justificativa": "...",
    "alertas": ["..."],
    "camposPendentes": ["..."]
  }
}
```

## Como testar com áudio

```bash
curl -X POST http://localhost:3001/api/gerar-projeto-por-audio \
  -F "audio=@audio.webm" \
  -F "autor=Vereador João" \
  -F "municipio=Iguatu" \
  -F "camara=Câmara Municipal"
```

## Como testar sem áudio

```bash
curl -X POST http://localhost:3001/api/gerar-projeto-por-audio \
  -H "Content-Type: application/json" \
  -d '{"transcricao":"Quero criar um projeto de lei para instituir uma campanha permanente de combate à violência contra a mulher nas escolas."}'
```

> Observação: a rota com áudio usa `multipart/form-data`. A rota com transcrição manual pode usar JSON.
