# R8 rules for the release daemon APK.

# Protobuf messages are built and parsed through reflection on their generated fields and methods.
-keep class com.tetrip.daemon.proto.** { *; }
-keepclassmembers class * extends com.google.protobuf.GeneratedMessageV3 { *; }

# gRPC finds some of its parts (compressors, load balancers, name resolvers) by class name.
-keep class io.grpc.** { *; }
-keepnames class io.grpc.okhttp.** { *; }

# Optional annotations and JVM-only classes the libraries reference but never need on Android.
-dontwarn com.google.errorprone.annotations.**
-dontwarn com.google.j2objc.annotations.**
-dontwarn javax.annotation.**
-dontwarn org.codehaus.mojo.animal_sniffer.**
-dontwarn com.google.re2j.**
-dontwarn org.conscrypt.**
-dontwarn org.bouncycastle.**
-dontwarn org.openjsse.**
# Client-side gRPC code (TLS settings of the old OkHttp API, DNS lookups through JNDI); the daemon is only a server.
-dontwarn com.squareup.okhttp.**
-dontwarn javax.naming.**
