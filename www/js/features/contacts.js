// Local contacts used by direct sharing, comments and messages.
import { STORAGE_CONTACTS } from "../config.js";
import { state } from "../state.js";
import { safeStorage } from "../core/storage.js";
import { getDeviceId, normalizeUid } from "../core/identity.js";
import { dom } from "../dom.js";

const { directShareContact, directShareUid, directShareError } = dom;

function defaultContactName(uid) {
  return "User #" + String(uid == null ? "" : uid).slice(0, 6);
}

function loadContacts() {
  const raw = safeStorage.get(STORAGE_CONTACTS);
  if (!raw) {
    return [];
  }
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    const seen = new Set();
    const result = [];
    parsed.forEach((item) => {
      const uid = normalizeUid(item && item.uid ? item.uid : "");
      if (!uid || seen.has(uid)) {
        return;
      }
      seen.add(uid);
      const name = String(item && item.name ? item.name : "").trim().slice(0, 40) || defaultContactName(uid);
      result.push({ uid, name });
    });
    return result.slice(0, 200);
  } catch (error) {
    return [];
  }
}

function saveContacts() {
  safeStorage.set(STORAGE_CONTACTS, JSON.stringify(state.contacts));
}

function getContact(uid) {
  const value = normalizeUid(uid);
  for (let i = 0; i < state.contacts.length; i += 1) {
    if (state.contacts[i].uid === value) {
      return state.contacts[i];
    }
  }
  return null;
}

function upsertContact(uid, name) {
  const value = normalizeUid(uid);
  if (!value) {
    return false;
  }
  const clean = String(name == null ? "" : name).trim().slice(0, 40) || defaultContactName(value);
  const existing = getContact(value);
  if (existing) {
    existing.name = clean;
  } else {
    state.contacts.unshift({ uid: value, name: clean });
    if (state.contacts.length > 200) {
      state.contacts.length = 200;
    }
  }
  saveContacts();
  return true;
}

function removeContact(uid) {
  const value = normalizeUid(uid);
  state.contacts = state.contacts.filter((contact) => contact.uid !== value);
  saveContacts();
}

function resolveDisplayName(uid) {
  const value = normalizeUid(uid);
  if (!value) {
    return "Гость";
  }
  if (value === getDeviceId()) {
    return "Вы";
  }
  const contact = getContact(value);
  if (contact && contact.name) {
    return contact.name;
  }
  return defaultContactName(value);
}

function formatWhen(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  try {
    return date.toLocaleString("ru-RU", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit"
    });
  } catch (error) {
    return date.toLocaleString();
  }
}

function renderDirectTargets(preferred) {
  if (!directShareContact) {
    return;
  }
  directShareContact.replaceChildren();
  const none = document.createElement("option");
  none.value = "";
  none.textContent = state.contacts.length ? "Выберите контакта…" : "Нет контактов — введите UID";
  directShareContact.appendChild(none);

  state.contacts.forEach((contact) => {
    const option = document.createElement("option");
    option.value = contact.uid;
    option.textContent = contact.name + " · " + contact.uid.slice(0, 8);
    directShareContact.appendChild(option);
  });

  const preferredUid = normalizeUid(preferred);
  if (preferredUid) {
    const known = state.contacts.some((contact) => contact.uid === preferredUid);
    directShareContact.value = known ? preferredUid : "";
    directShareUid.value = preferredUid;
  } else {
    directShareContact.value = "";
    directShareUid.value = "";
  }
  directShareError.hidden = true;
}

function contactInitial(uid) {
  const value = normalizeUid(uid);
  return value ? value.slice(0, 1).toUpperCase() : "?";
}

export {
  defaultContactName,
  loadContacts,
  saveContacts,
  getContact,
  upsertContact,
  removeContact,
  resolveDisplayName,
  formatWhen,
  contactInitial,
  renderDirectTargets
};
