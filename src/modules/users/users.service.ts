import { ObjectId } from "mongodb";

import { getDb } from "../../config/db.js";

/** Error carrying the HTTP status the controller should respond with. */
export class UserError extends Error {
  constructor(
    message: string,
    public readonly statusCode = 400,
  ) {
    super(message);
    this.name = "UserError";
  }
}

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  image: string | null;
  role: string;
  isActive: boolean;
  phone: string | null;
  storeId: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

interface RawUserDoc {
  _id: ObjectId;
  name?: string;
  email?: string;
  image?: string | null;
  role?: string;
  isActive?: boolean;
  phone?: string | null;
  storeId?: ObjectId | string | null;
  createdAt?: Date | string | null;
  updatedAt?: Date | string | null;
}

const toProfile = (doc: RawUserDoc): UserProfile => ({
  id: doc._id.toHexString(),
  name: doc.name ?? "",
  email: doc.email ?? "",
  image: doc.image ?? null,
  role: doc.role ?? "normal-user",
  isActive: doc.isActive !== false,
  phone: doc.phone ?? null,
  storeId:
    doc.storeId instanceof ObjectId
      ? doc.storeId.toHexString()
      : typeof doc.storeId === "string" && ObjectId.isValid(doc.storeId)
        ? doc.storeId
        : null,
  createdAt: doc.createdAt ? new Date(doc.createdAt).toISOString() : null,
  updatedAt: doc.updatedAt ? new Date(doc.updatedAt).toISOString() : null,
});

/** GET /api/v1/users/me — fetches the signed-in user's profile. */
export const getMyProfile = async (userId: string): Promise<UserProfile> => {
  if (!ObjectId.isValid(userId)) {
    throw new UserError("Invalid user session.", 401);
  }

  const user = await getDb()
    .collection<RawUserDoc>("user")
    .findOne({ _id: new ObjectId(userId) });
  if (!user) {
    throw new UserError("User profile not found.", 404);
  }

  return toProfile(user);
};

/**
 * PATCH /api/v1/users/me — updates safe profile fields (`name`, `image`,
 * `phone`, `email`) for the authenticated user. Role, `isActive`, and
 * `storeId` can never be changed through this endpoint.
 */
export const updateMyProfile = async (
  userId: string,
  body: unknown,
): Promise<UserProfile> => {
  if (!ObjectId.isValid(userId)) {
    throw new UserError("Invalid user session.", 401);
  }

  const input =
    typeof body === "object" && body !== null
      ? (body as Record<string, unknown>)
      : {};
  const errors: string[] = [];
  const patch: Record<string, unknown> = {};

  if (input.name !== undefined) {
    const name = typeof input.name === "string" ? input.name.trim() : "";
    if (!name) {
      errors.push("Name is required.");
    } else if (name.length < 2) {
      errors.push("Name must be at least 2 characters.");
    } else if (name.length > 120) {
      errors.push("Name must be 120 characters or fewer.");
    } else {
      patch.name = name;
    }
  }

  if (input.image !== undefined) {
    const image =
      input.image === null
        ? ""
        : typeof input.image === "string"
          ? input.image.trim()
          : null;
    if (image === null) {
      errors.push("Profile image must be a valid URL.");
    } else if (image && !/^https?:\/\/\S+$/i.test(image)) {
      errors.push("Profile image must be a valid http or https URL.");
    } else if (image.length > 500) {
      errors.push("Profile image URL must be 500 characters or fewer.");
    } else {
      patch.image = image || null;
    }
  }

  if (input.phone !== undefined) {
    const phone =
      input.phone === null
        ? ""
        : typeof input.phone === "string"
          ? input.phone.trim()
          : null;
    if (phone === null) {
      errors.push("Contact number must be a string.");
    } else if (phone && !/^[+\d][\d\s()-]{6,24}$/.test(phone)) {
      errors.push("Enter a valid contact number.");
    } else {
      patch.phone = phone || null;
    }
  }

  const _id = new ObjectId(userId);
  const collection = getDb().collection<RawUserDoc>("user");

  if (input.email !== undefined) {
    const email =
      typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      errors.push("Enter a valid email address.");
    } else {
      const taken = await collection.findOne(
        { email, _id: { $ne: _id } },
        { projection: { _id: 1 } },
      );
      if (taken) {
        errors.push("This email address is already in use.");
      } else {
        patch.email = email;
      }
    }
  }

  if (errors.length > 0) {
    throw new UserError(errors.join(" "), 400);
  }
  if (Object.keys(patch).length === 0) {
    throw new UserError("Nothing to update.", 400);
  }

  patch.updatedAt = new Date();
  await collection.updateOne({ _id }, { $set: patch });

  const updated = await collection.findOne({ _id });
  if (!updated) {
    throw new UserError("User profile not found.", 404);
  }
  return toProfile(updated);
};
