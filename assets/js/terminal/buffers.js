const DEFAULT_CONTENT = `label 'hello.' 10\njmp 50`;
const DEFAULT_MODE = 'plang';
const DEFAULT_NAME = 'Papert';

export const createCollection = (mints) => {
    const id = mints.id();
    const buffer = {
        id,
        work_id: null,
        base_id: null,
        name: DEFAULT_NAME,
        content: DEFAULT_CONTENT,
        mode: DEFAULT_MODE,
        attend: null,
        created: Date.now(),
        lastModified: Date.now(),
    };
    const items = new Map([[id, buffer]]);
    return { items, currentId: id };
};

export const loadCollection = (serialized, mints) => {
    const entries = Object.values(serialized || {});
    if (entries.length === 0) return createCollection(mints);

    const items = new Map();
    let currentId = null;

    for (const raw of entries) {
        const buffer = fillDefaults(raw, mints);
        items.set(buffer.id, buffer);
        if (raw.active) currentId = buffer.id;
    }

    if (!currentId) currentId = items.keys().next().value;

    return { items, currentId };
};

export const addBuffer = (collection, opts = {}, mints) => {
    const id = mints.id();
    const buffer = {
        id,
        work_id: typeof opts.work_id === "string" && opts.work_id ? opts.work_id : null,
        base_id: opts.base_id ?? null,
        name: opts.name || mints.name(),
        content: opts.content ?? '',
        mode: opts.mode ?? DEFAULT_MODE,
        origin: opts.origin ?? null,
        attend: null,
        created: Date.now(),
        lastModified: Date.now(),
    };
    const items = new Map(collection.items);
    items.set(id, buffer);
    return { collection: { items, currentId: collection.currentId }, id };
};

export const removeBuffer = (collection, id) => {
    if (!collection.items.has(id)) return collection;
    if (collection.items.size <= 1) return collection;

    const items = new Map(collection.items);
    items.delete(id);

    let currentId = collection.currentId;
    if (currentId === id) {
        const ids = Array.from(collection.items.keys());
        const idx = ids.indexOf(id);
        currentId = ids[idx + 1] || ids[idx - 1];
    }

    return { items, currentId };
};

export const selectCurrent = (collection, id) => {
    if (!collection.items.has(id)) return collection;
    return { items: collection.items, currentId: id };
};

export const renameBuffer = (collection, id, name) => {
    if (!collection.items.has(id)) return collection;
    const items = new Map(collection.items);
    const buffer = { ...items.get(id), name, lastModified: Date.now() };
    items.set(id, buffer);
    return { items, currentId: collection.currentId };
};

export const updateContent = (collection, id, content) => {
    if (!collection.items.has(id)) return collection;
    const items = new Map(collection.items);
    const buffer = { ...items.get(id), content, lastModified: Date.now() };
    items.set(id, buffer);
    return { items, currentId: collection.currentId };
};

export const updateAttend = (collection, id, offset) => {
    if (!collection.items.has(id)) return collection;
    const items = new Map(collection.items);
    items.set(id, { ...items.get(id), attend: offset });
    return { items, currentId: collection.currentId };
};

export const setWorkId = (collection, id, work_id) => {
    if (!collection.items.has(id) || typeof work_id !== "string" || !work_id) {
        return collection
    }
    const held = collection.items.get(id)
    if (held.work_id === work_id) return collection
    const items = new Map(collection.items)
    items.set(id, { ...held, work_id })
    return { items, currentId: collection.currentId }
};

export const setBaseId = (collection, id, base_id) => {
    const held = collection.items.get(id)
    if (!held || base_id === undefined || held.base_id === base_id) return collection
    const items = new Map(collection.items)
    items.set(id, { ...held, base_id })
    return { items, currentId: collection.currentId }
};

export const nextId = (collection) => {
    const ids = Array.from(collection.items.keys());
    const idx = ids.indexOf(collection.currentId);
    return ids[(idx + 1) % ids.length];
};

export const prevId = (collection) => {
    const ids = Array.from(collection.items.keys());
    const idx = ids.indexOf(collection.currentId);
    return ids[idx === 0 ? ids.length - 1 : idx - 1];
};

export const currentBuffer = (collection) =>
    collection.currentId ? collection.items.get(collection.currentId) ?? null : null;

export const bufferList = (collection) =>
    Array.from(collection.items.values()).map(b => ({
        id: b.id,
        name: b.name,
        mode: b.mode,
        active: b.id === collection.currentId,
        modified: b.lastModified,
        hasOrigin: b.origin !== null,
    }));

export const serialize = (collection) => {
    const data = {};
    for (const [id, buffer] of collection.items) {
        data[id] = {
            id,
            work_id: buffer.work_id,
            base_id: buffer.base_id ?? null,
            name: buffer.name,
            active: collection.currentId === id,
            content: buffer.content,
            mode: buffer.mode,
            attend: buffer.attend ?? null,
            origin: buffer.origin ?? null,
            created: buffer.created,
            lastModified: buffer.lastModified,
        };
    }
    return data;
};

const fillDefaults = (raw, mints) => ({
    id: raw.id ?? mints.id(),
    work_id: typeof raw.work_id === "string" && raw.work_id ? raw.work_id : null,
    base_id: typeof raw.base_id === 'string' && raw.base_id ? raw.base_id : null,
    name: raw.name ?? mints.name(),
    content: raw.content ?? DEFAULT_CONTENT,
    mode: raw.mode ?? DEFAULT_MODE,
    attend: raw.attend ?? null,
    origin: raw.origin ?? null,
    created: raw.created ?? Date.now(),
    lastModified: raw.lastModified ?? Date.now(),
});
