# libtorrent4j uses generated SWIG/JNI bridge classes. Keep their names and members
# stable so R8 cannot rename or remove classes referenced from native code.
-keep class org.libtorrent4j.** { *; }
-keep class org.libtorrent4j.swig.** { *; }
-keepclasseswithmembernames class * {
    native <methods>;
}
-dontwarn org.libtorrent4j.**
