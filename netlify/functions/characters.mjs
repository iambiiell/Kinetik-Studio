import { ensureSchema, getPool, isDatabaseConfigured, mapCharacterRow } from './_lib/db.mjs';
import {
  getQueryParam,
  jsonResponse,
  methodNotAllowed,
  parseJsonBody,
  sanitizeId,
  sanitizeString,
  stripInlineDataUris,
} from './_lib/http.mjs';

const DEFAULT_NEGATIVE = 'sem texto na tela, sem marca d’água, sem legendas embutidas';

function cleanImages(images) {
  if (!Array.isArray(images)) return [];
  return images
    .filter((img) => img && typeof img === 'object')
    .slice(0, 12)
    .map((img, i) => ({
      id: sanitizeId(img.id) || `img-${i}`,
      angle: ['frontal', 'perfil', 'tres_quartos'].includes(img.angle) ? img.angle : 'frontal',
      url: stripInlineDataUris(sanitizeString(img.url, 1500)),
      fileName: sanitizeString(img.fileName, 200),
    }));
}

function cleanVoice(voice) {
  if (!voice || typeof voice !== 'object') {
    return { voiceId: 'v_personagem_01' };
  }
  const safe = stripInlineDataUris(voice);
  return {
    ...safe,
    voiceId:
      sanitizeString(safe.voiceId, 100)
        .toLowerCase()
        .replace(/[^a-z0-9_-]/g, '_')
        .replace(/^_+|_+$/g, '') || 'v_personagem_01',
    fileName: safe.fileName ? sanitizeString(safe.fileName, 200) : undefined,
    audioUrl: safe.audioUrl ? sanitizeString(safe.audioUrl, 1500) : undefined,
    notes: safe.notes ? sanitizeString(safe.notes, 800) : undefined,
  };
}

export async function handler(event) {
  const method = event?.httpMethod || 'GET';
  if (method === 'OPTIONS') {
    return { statusCode: 204, headers: {}, body: '' };
  }

  if (!isDatabaseConfigured()) {
    return jsonResponse(503, { error: 'DATABASE_URL não configurada no ambiente.' });
  }

  const pool = getPool();
  if (!pool) {
    return jsonResponse(503, { error: 'Pool PostgreSQL indisponível.' });
  }

  try {
    await ensureSchema(pool);

    if (method === 'GET') {
      const id = sanitizeId(getQueryParam(event, 'id'));
      if (id) {
        const res = await pool.query('SELECT * FROM characters WHERE id = $1', [id]);
        if (res.rowCount === 0) {
          return jsonResponse(404, { error: 'Personagem não encontrado.' });
        }
        return jsonResponse(200, { character: mapCharacterRow(res.rows[0]) });
      }
      const res = await pool.query('SELECT * FROM characters ORDER BY created_at ASC');
      return jsonResponse(200, { characters: res.rows.map(mapCharacterRow) });
    }

    if (method === 'POST') {
      const parsed = parseJsonBody(event);
      if (!parsed.ok) return jsonResponse(400, { error: parsed.error });
      const body = parsed.data;

      const id = sanitizeId(body.id) || `char-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const name = sanitizeString(body.name, 140) || 'Novo Personagem';
      const role = sanitizeString(body.role, 240);
      const physicalDescription = sanitizeString(body.physicalDescription ?? body.physical_description, 2500);
      const stylePrompt = sanitizeString(body.stylePrompt ?? body.style_prompt, 2500);
      const negativePrompt =
        sanitizeString(body.negativePrompt ?? body.negative_prompt, 1000) || DEFAULT_NEGATIVE;
      const images = cleanImages(body.images);
      const voice = cleanVoice(body.voice);

      const res = await pool.query(
        `INSERT INTO characters (
          id, name, role, physical_description, style_prompt, negative_prompt, images, voice, created_at, updated_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, NOW(), NOW())
        ON CONFLICT (id) DO UPDATE SET
          name = EXCLUDED.name,
          role = EXCLUDED.role,
          physical_description = EXCLUDED.physical_description,
          style_prompt = EXCLUDED.style_prompt,
          negative_prompt = EXCLUDED.negative_prompt,
          images = EXCLUDED.images,
          voice = EXCLUDED.voice,
          updated_at = NOW()
        RETURNING *`,
        [
          id,
          name,
          role,
          physicalDescription,
          stylePrompt,
          negativePrompt,
          JSON.stringify(images),
          JSON.stringify(voice),
        ]
      );
      return jsonResponse(201, { character: mapCharacterRow(res.rows[0]) });
    }

    if (method === 'PUT') {
      const parsed = parseJsonBody(event);
      if (!parsed.ok) return jsonResponse(400, { error: parsed.error });
      const body = parsed.data;
      const id = sanitizeId(body.id || getQueryParam(event, 'id'));
      if (!id) {
        return jsonResponse(400, { error: 'Informe o id do personagem para atualizar.' });
      }

      const existing = await pool.query('SELECT * FROM characters WHERE id = $1', [id]);
      if (existing.rowCount === 0) {
        return jsonResponse(404, { error: 'Personagem não encontrado.' });
      }
      const cur = existing.rows[0];
      const name = body.name !== undefined ? sanitizeString(body.name, 140) || cur.name : cur.name;
      const role = body.role !== undefined ? sanitizeString(body.role, 240) : cur.role;
      const physicalDescription =
        body.physicalDescription !== undefined || body.physical_description !== undefined
          ? sanitizeString(body.physicalDescription ?? body.physical_description, 2500)
          : cur.physical_description;
      const stylePrompt =
        body.stylePrompt !== undefined || body.style_prompt !== undefined
          ? sanitizeString(body.stylePrompt ?? body.style_prompt, 2500)
          : cur.style_prompt;
      const negativePrompt =
        body.negativePrompt !== undefined || body.negative_prompt !== undefined
          ? sanitizeString(body.negativePrompt ?? body.negative_prompt, 1000) || DEFAULT_NEGATIVE
          : cur.negative_prompt;
      const images = body.images !== undefined ? cleanImages(body.images) : cur.images;
      const voice =
        body.voice !== undefined
          ? cleanVoice({ ...(cur.voice || {}), ...(body.voice || {}) })
          : cur.voice;

      const updated = await pool.query(
        `UPDATE characters
         SET name = $2, role = $3, physical_description = $4, style_prompt = $5,
             negative_prompt = $6, images = $7::jsonb, voice = $8::jsonb, updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [
          id,
          name,
          role,
          physicalDescription,
          stylePrompt,
          negativePrompt,
          JSON.stringify(images),
          JSON.stringify(voice),
        ]
      );
      return jsonResponse(200, { character: mapCharacterRow(updated.rows[0]) });
    }

    if (method === 'DELETE') {
      const parsed = parseJsonBody(event);
      const id = sanitizeId(getQueryParam(event, 'id') || (parsed.ok ? parsed.data.id : ''));
      if (!id) {
        return jsonResponse(400, { error: 'Informe o id do personagem para excluir.' });
      }
      const deleted = await pool.query('DELETE FROM characters WHERE id = $1 RETURNING id', [id]);
      if (deleted.rowCount === 0) {
        return jsonResponse(404, { error: 'Personagem não encontrado.' });
      }
      return jsonResponse(200, { ok: true, id });
    }

    return methodNotAllowed(['GET', 'POST', 'PUT', 'DELETE']);
  } catch (err) {
    console.error('[Aiven /api/characters] Erro:', err?.message || err);
    return jsonResponse(500, { error: 'Falha ao processar personagens no PostgreSQL da Aiven.' });
  }
}
