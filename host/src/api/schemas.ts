import { Type, type Static, type TEnum } from '@fastify/type-provider-typebox';

/** One of a few fixed values. */
export const OneOf = <const T extends (string | number)[]>(...values: T): TEnum<T> =>
  Type.Enum<T>(values);

export const Strings = Type.Array(Type.String());
export const Id = Type.Object({ id: Type.String() });
export const Name = Type.Object({ name: Type.String() });
export const Paths = Type.Object({ paths: Strings });

/** Songs: some by path, one song, an album, an artist or a folder. */
export const Selection = Type.Object({
  paths: Type.Optional(Strings),
  cataloguePath: Type.Optional(Type.String()),
  albumId: Type.Optional(Type.String()),
  artist: Type.Optional(Type.String()),
  folder: Type.Optional(Type.String()),
});
export type Selection = Static<typeof Selection>;
